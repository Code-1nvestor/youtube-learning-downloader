/**
 * download.service.ts — 下载执行服务
 *
 * 职责：构建 yt-dlp 下载命令、解析实时进度、执行下载流程。
 * 不管理队列调度（由 queue.service.ts 负责），只负责"单个任务的执行"。
 *
 * 关键 yt-dlp 参数说明：
 * - --newline              每行一个进度更新（默认用 \r 覆盖，无法逐行解析）
 * - --progress-template    自定义进度输出格式（JSON，比正则解析更可靠）
 * - --continue             断点续传（恢复已下载的部分文件）
 * - --no-overwrites        不覆盖已存在的完整文件
 * - --embed-subs           将字幕嵌入视频容器
 * - --write-subs           外挂字幕文件
 * - --write-auto-subs      自动生成字幕
 *
 * 进度解析策略：
 * 使用 --progress-template 输出 JSON 格式进度，比正则解析文本更稳定。
 * 格式: {"percent":42.3,"speed":2415919,"eta":41,"total_bytes":164000000,...}
 */

import {
  runProcessStreaming,
  type ProcessResult,
  type StreamingProcessOptions,
} from '../core/process.ts';
import { contextualizeYtDlpProxyError, sanitizeYtDlpDiagnostic, translateDownloadError } from '../core/yt-dlp-errors.ts';
import { getYtDlpNetworkArgs, getYtDlpProcessEnv, type ProxyFailureReporter, type ProxyUrlProvider } from '../core/yt-dlp-network.ts';
import { getYtDlpRuntimeArgs, type YoutubeRuntimeConfig } from '../core/yt-dlp-runtime.ts';
import fs from 'node:fs';
import path from 'node:path';
import type { CookieArg } from '../types/auth.ts';
import type { GentleSettings } from '../types/settings.ts';
import type {
  DownloadAuthenticationMode,
  DownloadTask,
  ProgressInfo,
} from '../types/download.ts';
import { AppError } from '../types/errors.ts';
import { parseDownloadProgress } from './download-progress.ts';

const MIB = 1024 * 1024;
const UNKNOWN_DOWNLOAD_RESERVE_BYTES = 256 * MIB;
const DOWNLOAD_OVERHEAD_BYTES = 64 * MIB;
const FORMAT_RECHECK_TIMEOUT_MS = 25_000;

export interface DownloadCallbacks {
  /** 进度更新（每行进度输出触发一次） */
  onProgress: (info: ProgressInfo) => void;
  /** yt-dlp stderr 警告行（非致命，用于日志） */
  onWarning?: (line: string) => void;
}

export interface DownloadServiceOptions {
  /** yt-dlp 可执行文件名或路径 */
  binary: string;
  /** ffmpeg executable or directory, used by packaged builds. */
  ffmpegBinary?: string;
  /** Deno executable used by yt-dlp's YouTube EJS challenge solver. */
  denoBinary?: string;
  /** Current PO Token provider profile; absent means direct YouTube access only. */
  getYoutubeRuntimeConfig?: () => YoutubeRuntimeConfig;
  /** Cookie 参数提供者（可选，运行时动态读取） */
  getCookieArg?: () => CookieArg | undefined;
  /** 代理地址提供者（可选，运行时动态读取） */
  getProxyUrl?: ProxyUrlProvider;
  onProxyFailure?: ProxyFailureReporter;
  getGentleSettings?: () => GentleSettings;
  /** 测试或特殊环境可覆盖磁盘可用空间读取；null 表示无法判断。 */
  getAvailableDiskBytes?: (targetPath: string) => number | null;
  /** 每个任务的下载分片与合并中间文件根目录。 */
  tempRootPath: string;
  /** 测试可替换流式进程执行器。 */
  runProcessStreaming?: StreamingProcessRunner;
}

type StreamingProcessRunner = (
  command: string,
  args: string[],
  options?: StreamingProcessOptions,
) => Promise<ProcessResult>;

export class DownloadService {
  private readonly binary: string;
  private readonly ffmpegBinary?: string;
  private readonly denoBinary?: string;
  private readonly getYoutubeRuntimeConfig?: () => YoutubeRuntimeConfig;
  private readonly getCookieArg?: () => CookieArg | undefined;
  private readonly getProxyUrl?: ProxyUrlProvider;
  private readonly onProxyFailure?: ProxyFailureReporter;
  private readonly getGentleSettings?: () => GentleSettings;
  private readonly getAvailableDiskBytes: (targetPath: string) => number | null;
  private readonly tempRootPath: string;
  private readonly processRunner: StreamingProcessRunner;

  constructor(options: DownloadServiceOptions) {
    this.binary = options.binary;
    this.ffmpegBinary = options.ffmpegBinary;
    this.denoBinary = options.denoBinary;
    this.getYoutubeRuntimeConfig = options.getYoutubeRuntimeConfig;
    this.getCookieArg = options.getCookieArg;
    this.getProxyUrl = options.getProxyUrl;
    this.onProxyFailure = options.onProxyFailure;
    this.getGentleSettings = options.getGentleSettings;
    this.getAvailableDiskBytes = options.getAvailableDiskBytes ?? readAvailableDiskBytes;
    this.tempRootPath = path.resolve(options.tempRootPath);
    this.processRunner = options.runProcessStreaming ?? runProcessStreaming;
  }

  /**
   * 执行单个下载任务。
   *
   * @param task 下载任务（已包含 outputPath、formatId 等全部信息）
   * @param signal AbortSignal，外部 abort 时终止下载
   * @param callbacks 进度回调
   * @throws {AppError} DOWNLOAD_FAILED / YT_DLP_MISSING / RATE_LIMITED 等
   */
  async download(
    task: DownloadTask,
    signal: AbortSignal,
    callbacks: DownloadCallbacks,
  ): Promise<void> {
    this.checkDiskSpace(task);
    fs.mkdirSync(this.getTaskTempPath(task), { recursive: true });

    const authentication = task.authentication ?? 'auto';
    try {
      await this.runDownloadAttempt(task, authentication, signal, callbacks);
    } catch (error) {
      const cookieAvailable = Boolean(this.getCookieArg?.());
      if (
        authentication !== 'anonymous'
        || !cookieAvailable
        || signal.aborted
        || !shouldRetryDownloadWithCookie(error)
      ) {
        throw error;
      }

      callbacks.onWarning?.(
        '匿名下载触发 YouTube 登录验证，正在使用 Cookie 重试；保持原格式 ID，不会静默降低画质',
      );
      callbacks.onProgress({
        stage: 'preparing',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        speed: '',
        eta: '',
      });
      await this.runDownloadAttempt(task, 'cookie', signal, callbacks, true);
    }

    this.cleanupTaskTempArtifacts(task);
  }

  private async runDownloadAttempt(
    task: DownloadTask,
    authentication: DownloadAuthenticationMode,
    signal: AbortSignal,
    callbacks: DownloadCallbacks,
    allowDefaultClientFallback = false,
  ): Promise<void> {
    signal.throwIfAborted();
    if (authentication === 'cookie' && !this.getCookieArg?.()) {
      throw new AppError('COOKIE_ERROR', '该任务需要 Cookie，但当前 Cookie 配置已被清除，请重新授权后重试');
    }
    const proxyUrl = await this.getProxyUrl?.();
    signal.throwIfAborted();
    const args = this.buildDownloadArgs(task, authentication, proxyUrl);

    try {
      await this.executeAttempt(task, args, signal, callbacks, proxyUrl);
    } catch (error) {
      signal.throwIfAborted();
      if (!allowDefaultClientFallback || authentication !== 'cookie' || task.accessMode !== 'pot'
        || !(error instanceof AppError) || error.code !== 'FORMAT_UNAVAILABLE'
        || !isPinnedFormatSelector(task.formatId)) {
        throw error;
      }

      // Only change the YouTube client. Keep the Cookie attempt's proxy and the
      // exact selected track(s), including every audio alternative, unchanged.
      const cookie = this.getCookieArg?.();
      if (!cookie) throw new AppError('COOKIE_ERROR', 'Cookie 配置已被清除，请重新授权后重试');
      const defaultArgs = this.buildDownloadArgs({ ...task, accessMode: 'direct' }, 'cookie', proxyUrl);
      callbacks.onWarning?.('Cookie 登录后的 mweb 不提供原格式，正在用默认客户端校验原格式；代理和画质编号保持不变');
      const checked = await this.executeAttempt(task,
        ['--simulate', '--print', '%(id)s', ...defaultArgs], signal, callbacks, proxyUrl, true);
      if (checked.stdout.trim() !== task.videoId) {
        throw new AppError('FORMAT_UNAVAILABLE', '原格式校验未返回同一视频，已停止下载；请重新解析并选择格式');
      }
      signal.throwIfAborted();
      const currentCookie = this.getCookieArg?.();
      if (currentCookie?.flag !== cookie.flag || currentCookie.value !== cookie.value) {
        throw new AppError('COOKIE_ERROR', '校验期间 Cookie 配置已变化，请重新解析后重试');
      }
      callbacks.onWarning?.('默认客户端已确认原格式可用，继续按原画质下载；仍使用同一代理');
      await this.executeAttempt(task, defaultArgs, signal, callbacks, proxyUrl);
    }
  }

  private async executeAttempt(
    task: DownloadTask,
    args: string[],
    signal: AbortSignal,
    callbacks: DownloadCallbacks,
    proxyUrl: string | undefined,
    simulate = false,
  ): Promise<ProcessResult> {
    signal.throwIfAborted();
    // The streaming runner has no built-in timeout: abort the validation process
    // explicitly, while letting ordinary downloads run until done or cancelled.
    const timeout = new AbortController();
    const timer = simulate ? setTimeout(() => timeout.abort(), FORMAT_RECHECK_TIMEOUT_MS) : undefined;
    timer?.unref();
    let result: ProcessResult;
    try {
      result = await this.processRunner(this.binary, args, {
      signal: simulate ? AbortSignal.any([signal, timeout.signal]) : signal,
      env: getYtDlpProcessEnv(proxyUrl),
      onStdoutLine: (line) => {
        if (simulate) return;
        const progress = this.parseProgress(line);
        if (progress) callbacks.onProgress(progress);
      },
      onStderrLine: (line) => {
        const progress = this.parseProgress(line);
        if (progress) {
          if (!simulate) callbacks.onProgress(progress);
          return;
        }
        if (/^\s*ERROR:/i.test(line)) return; // Log the translated, safe error below.
        const safeLine = sanitizeYtDlpDiagnostic(line);
        if (safeLine) callbacks.onWarning?.(safeLine);
      },
      });
    } catch (error) {
      signal.throwIfAborted();
      if (!timeout.signal.aborted) throw contextualizeYtDlpProxyError(error, proxyUrl, this.onProxyFailure);
      throw new AppError('TIMEOUT', '重新校验原下载格式超时（25 秒），请稍后重试');
    } finally {
      clearTimeout(timer);
    }
    signal.throwIfAborted();
    if (timeout.signal.aborted) {
      throw new AppError('TIMEOUT', '重新校验原下载格式超时（25 秒），请稍后重试');
    }

    if (result.exitCode !== 0) {
      const error = translateDownloadError(result.stderr, task.title);
      callbacks.onWarning?.(`yt-dlp [${error.code}]: ${error.message}`);
      throw contextualizeYtDlpProxyError(error, proxyUrl, this.onProxyFailure);
    }
    return result;
  }

  /** 暂停/失败保留分片；取消或移除任务时只清理该任务的隔离目录。 */
  cleanupTaskTempArtifacts(task: DownloadTask): void {
    const taskTempPath = this.getTaskTempPath(task);
    try {
      fs.rmSync(taskTempPath, { recursive: true, force: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.warn(`[download] 无法清理任务临时目录 ${task.id}:`, error);
      }
    }
  }

  /** 取消任务时，进程退出后清理隔离分片及这个任务自己的目标文件。 */
  discardTaskArtifacts(task: DownloadTask): void {
    this.cleanupTaskTempArtifacts(task);
    try {
      const output = fs.statSync(task.outputPath, { throwIfNoEntry: false });
      if (output?.isFile()) fs.unlinkSync(task.outputPath);
    } catch (error) {
      console.warn(`[download] 无法清理已取消任务的输出 ${task.id}:`, error);
    }
  }

  getTaskTempPath(task: DownloadTask): string {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(task.id)) {
      throw new AppError('PATH_NOT_ALLOWED', '任务 ID 无法用于临时目录');
    }
    const candidate = path.resolve(this.tempRootPath, task.id);
    const relative = path.relative(this.tempRootPath, candidate);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new AppError('PATH_NOT_ALLOWED', '任务临时目录超出允许范围');
    }
    return candidate;
  }

  /** 在启动 yt-dlp 前预留下载、合并与转码所需空间。 */
  checkDiskSpace(task: DownloadTask): void {
    let availableBytes: number | null;
    try {
      availableBytes = this.getAvailableDiskBytes(path.dirname(task.outputPath));
    } catch (error) {
      console.warn('[download] 无法读取磁盘可用空间，将继续下载:', error);
      return;
    }
    if (availableBytes === null) {
      console.warn('[download] 当前系统不支持磁盘空间预检，将继续下载');
      return;
    }

    const requiredBytes = calculateRequiredDiskBytes(task.estimatedBytes, task.downloadedBytes);
    if (availableBytes < requiredBytes) {
      throw new AppError(
        'DISK_FULL',
        `磁盘剩余空间不足：至少需要 ${formatDiskBytes(requiredBytes)}，当前可用 ${formatDiskBytes(availableBytes)}`,
        { availableBytes, requiredBytes },
      );
    }
  }

  // ——————————————————————————————————————————
  // 命令构建
  // ——————————————————————————————————————————

  /**
   * 构建 yt-dlp 下载命令参数。
   * 独立为公开方法便于测试和审查。
   */
  buildDownloadArgs(
    task: DownloadTask,
    authentication: DownloadAuthenticationMode = task.authentication ?? 'auto',
    proxyUrl?: string,
  ): string[] {
    if (
      (task.container === 'mp3' || task.container === 'm4a') &&
      task.subtitleMode === 'embed'
    ) {
      throw new AppError(
        'INVALID_PARAM',
        `纯音频 ${task.container.toUpperCase()} 不支持嵌入字幕，请改用外挂 SRT`,
      );
    }
    const args: string[] = [];

    // 格式选择
    args.push('-f', task.formatId);

    // 使用相对输出名 + 独立 home/temp 路径，确保中间分片不会散落在下载目录。
    // yt-dlp 会在成功后才把中间文件从 temp 移到最终 home 目录。
    args.push('--paths', `home:${path.dirname(task.outputPath)}`);
    args.push('--paths', `temp:${this.getTaskTempPath(task)}`);
    args.push('-o', path.basename(task.outputPath));

    if (this.ffmpegBinary && this.ffmpegBinary !== 'ffmpeg') {
      args.push('--ffmpeg-location', this.ffmpegBinary);
    }

    // 输出容器必须由 yt-dlp/ffmpeg 真正处理，不能只修改文件扩展名。
    if (task.container === 'mp3' || task.container === 'm4a') {
      args.push('--extract-audio', '--audio-format', task.container);
    } else if (task.container === 'mp4') {
      // 4K is commonly WebM/VP9/AV1 only. Preserve resolution and transcode only
      // when the locked source cannot be represented as MP4 directly.
      args.push('--merge-output-format', 'mp4/mkv');
      args.push('--recode-video', 'mp4');
    } else if (task.container === 'webm') {
      // 登录 Cookie 可能使 YouTube 只返回 MP4/HLS。优先直接合并原生 WebM；
      // 若实际轨道不是 WebM，则先使用兼容的中间容器，再由 ffmpeg 真正转码。
      args.push('--merge-output-format', 'webm/mkv');
      args.push('--recode-video', 'webm');
    }

    // 进度输出：JSON 格式，每行一个更新
    // 字段：downloaded_bytes, total_bytes, speed, eta, fragment_index...
    args.push('--newline');
    args.push('--progress-template', '{"status":"%(progress.status)s","percent":"%(progress._percent_str)s","speed":"%(progress._speed_str)s","eta":"%(progress._eta_str)s","downloaded_bytes":"%(progress.downloaded_bytes)s","total_bytes":"%(progress._total_bytes)s","vcodec":"%(info.vcodec)s","acodec":"%(info.acodec)s","format_id":"%(info.format_id)s"}');

    // 断点续传 + 不覆盖
    args.push('--continue');
    args.push('--no-overwrites');

    // 字幕处理
    if (task.subtitleLangs.length > 0 && task.subtitleMode !== 'none') {
      const langs = task.subtitleLangs.join(',');
      args.push('--sub-langs', langs);
      args.push('--sub-format', 'srt');

      if (task.subtitleMode === 'embed') {
        args.push('--write-subs', '--embed-subs');
        if (task.autoSubtitle) {
          args.push('--write-auto-subs');
        }
      } else if (task.subtitleMode === 'separate') {
        args.push('--write-subs');
        if (task.autoSubtitle) {
          args.push('--write-auto-subs');
        }
        // 转换为 SRT 格式
        args.push('--convert-subs', 'srt');
      }
    }

    // 抑制非必要输出
    args.push('--no-warnings');
    args.push('--no-playlist');

    const gentle = this.getGentleSettings?.();
    if (gentle?.gentleMode) {
      args.push('--limit-rate', `${gentle.gentleRateLimitMbps}M`);
      args.push('--concurrent-fragments', '1');
      args.push('--sleep-requests', '1');
    }

    // 注入代理；仅 Cookie 解析得到的任务或兼容旧任务才附加 Cookie。
    const youtubeRuntime = {
      denoBinary: this.denoBinary,
      remoteEjs: true,
      ...this.getYoutubeRuntimeConfig?.(),
    } satisfies YoutubeRuntimeConfig;
    const accessMode = task.accessMode ?? 'direct';
    if (accessMode === 'pot' && !youtubeRuntime.poTokenProvider) {
      throw new AppError(
        'POT_PROVIDER_UNAVAILABLE',
        '该任务锁定了 PO Token 格式，但本地 Token Provider 当前不可用；为避免降画质，任务已停止',
      );
    }
    args.push(...getYtDlpRuntimeArgs(youtubeRuntime, accessMode));
    args.push(...getYtDlpNetworkArgs(
      proxyUrl,
      authentication === 'anonymous' ? undefined : this.getCookieArg,
    ));

    // 目标 URL
    args.push(`https://www.youtube.com/watch?v=${task.videoId}`);

    return args;
  }

  // ——————————————————————————————————————————
  // 进度解析
  // ——————————————————————————————————————————

  /**
   * 解析 yt-dlp --progress-template 输出的 JSON 进度行。
   *
   * 输出示例（单行 JSON）：
   * {"percent":" 42.3%","speed":" 2.34MiB/s","eta":" 00:41","downloaded_bytes":69000000,"total_bytes":164000000}
   *
   * 注意：percent/speed/eta 是 yt-dlp 格式化后的字符串（含前导空格），
   * 需要清洗。total_bytes 可能为 NaN（直播/未知大小）。
   */
  parseProgress(line: string): ProgressInfo | null {
    return parseDownloadProgress(line);
  }
}

function shouldRetryDownloadWithCookie(error: unknown): boolean {
  return error instanceof AppError && error.code === 'RATE_LIMITED';
}

/** Only fixed track IDs can guarantee that a different client will not lower quality. */
function isPinnedFormatSelector(selector: string): boolean {
  return /^\d+(?:\+\d+)?$/.test(selector)
    || /^(\d+)\+bestaudio(?:\[ext=(?:webm|m4a)\])?(?:\/\1\+bestaudio)?$/.test(selector);
}

export function calculateRequiredDiskBytes(estimatedBytes: number, downloadedBytes = 0): number {
  if (!Number.isFinite(estimatedBytes) || estimatedBytes <= 0) {
    return UNKNOWN_DOWNLOAD_RESERVE_BYTES;
  }
  const remainingBytes = Math.max(estimatedBytes - Math.max(downloadedBytes, 0), 0);
  return Math.ceil(remainingBytes * 1.15) + DOWNLOAD_OVERHEAD_BYTES;
}

function readAvailableDiskBytes(targetPath: string): number | null {
  if (typeof fs.statfsSync !== 'function') return null;
  const stats = fs.statfsSync(targetPath, { bigint: true });
  const available = stats.bavail * stats.bsize;
  return available > BigInt(Number.MAX_SAFE_INTEGER)
    ? Number.MAX_SAFE_INTEGER
    : Number(available);
}

function formatDiskBytes(bytes: number): string {
  if (bytes < 1024 * MIB) return `${Math.ceil(bytes / MIB)} MiB`;
  return `${(bytes / (1024 * MIB)).toFixed(1)} GiB`;
}
