/**
 * core/yt-dlp-errors.ts - yt-dlp stderr -> AppError 统一翻译
 *
 * yt-dlp.service.ts 和 download.service.ts 都需要把 yt-dlp 的
 * stderr 文本翻译成结构化 AppError。此模块集中维护映射规则，
 * YouTube 侧文案变化时只需改这一处。
 *
 * 维护说明：模式串来自 yt-dlp 实际输出，YouTube 侧文案变化时需同步更新。
 */

import { AppError } from '../types/errors.ts';
import { tail } from './utils.ts';
import type { ProxyFailureReporter } from './yt-dlp-network.ts';

const MAX_DIAGNOSTIC_LENGTH = 400;

/** 可写入日志/界面的摘要；原始 stderr 只保留在内部 details 中。 */
export function sanitizeYtDlpDiagnostic(text: string): string {
  const lines = text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .split(/\r?\n/)
    .map((line) => {
      const clean = line.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
      // 整行隐藏，避免只遮住一个值而留下同一行的其他凭据。
      if (/cookies?|authorization|(?:po[ _-]?)?token|visitor[ _-]?data|password|passwd|api[ _-]?key|\b(?:SAPISID|APISID|SSID|HSID|SID|LOGIN_INFO)\s*[=:]/i.test(clean)) {
        return '[已隐藏敏感诊断信息]';
      }
      return clean
        .replace(/(?:[a-z][a-z\d+.-]*:\/\/|\/\/)[^\s"'<>]+/gi, '[URL 已隐藏]')
        .replace(/[a-z\d_+/.=-]{40,}/gi, '[长标识已隐藏]');
    })
    .filter(Boolean);
  return lines.join(' | ').slice(0, MAX_DIAGNOSTIC_LENGTH);
}

function unknownErrorMessage(stderr: string, context: string): string {
  const lines = stderr.split(/\r?\n/).filter((line) => line.trim());
  const fatalLines = lines.filter((line) => /^\s*(?:\x1b\[[0-?]*[ -/]*[@-~])*ERROR:/i.test(line));
  const summary = sanitizeYtDlpDiagnostic(fatalLines.at(-1) ?? lines.at(-1) ?? '')
    || '未提供具体错误';
  return `${sanitizeYtDlpDiagnostic(context).slice(0, 100)}: yt-dlp 未识别错误：${summary}`
    .slice(0, MAX_DIAGNOSTIC_LENGTH);
}

function isTransportFailure(stderr: string): boolean {
  return /proxyerror|proxy connection|unable to connect|failed to (?:establish (?:a )?new connection|connect)|connection (?:refused|reset|aborted)|connectionrefusederror|remote end closed|network (?:is )?unreachable|no route to host|name or service not known|temporary failure in name resolution|getaddrinfo|timed? out|timeouterror|winerror (?:10061|10060|10051|10054)/i.test(stderr);
}

/** 只给真实传输失败添加代理上下文，保留 Cookie、风控和视频本身的错误。 */
export function contextualizeYtDlpProxyError(
  error: unknown,
  proxyUrl?: string,
  onProxyFailure?: ProxyFailureReporter,
): unknown {
  if (proxyUrl === undefined || !(error instanceof AppError)) return error;
  const details = error.details as { stderr?: unknown } | undefined;
  const transportFailure = error.code === 'TIMEOUT'
    || (error.code === 'NETWORK_ERROR' && typeof details?.stderr === 'string' && isTransportFailure(details.stderr));
  if (!transportFailure) return error;
  const contextualized = proxyUrl.trim()
    ? new AppError('NETWORK_ERROR', '代理不可用（连接失败或超时），请检查代理软件是否启动或切换档位', {
      proxyUnavailable: true,
      original: error.details,
    })
    : error;
  // 日志或缓存回调不能覆盖原始网络错误。
  try { onProxyFailure?.(proxyUrl, contextualized); } catch { /* Keep the original failure. */ }
  return contextualized;
}

/** 仅匹配 yt-dlp 明确的 Cookie 读取/格式错误，避免误判普通文件或网络错误。 */
export function translateCookieError(stderr: string): AppError | null {
  const text = stderr.toLowerCase();

  if (/\bcookies?\b(?:\s+(?:are|is|have|has|were|was|been)){0,3}\s+(?:no longer valid|expired|rotated)\b/.test(text)) {
    return new AppError(
      'COOKIE_ERROR',
      'YouTube 登录 Cookie 已失效，请重新登录并更新 Cookie 后重试',
      { stderr: tail(stderr) },
    );
  }
  if (/could not copy .*cookies? database/.test(text)) {
    return new AppError(
      'COOKIE_ERROR',
      '无法复制浏览器 Cookie 数据库，请完全关闭所选浏览器后重试；仍失败时改用最新导出的 Cookie 文件',
      { stderr: tail(stderr) },
    );
  }
  if (text.includes('failed to decrypt with dpapi')) {
    return new AppError(
      'COOKIE_ERROR',
      'Windows 无法解密浏览器 Cookie，请改用 Firefox，或导入最新的 Netscape Cookie 文件',
      { stderr: tail(stderr) },
    );
  }
  if (/could not find .*cookies database/.test(text)) {
    return new AppError(
      'COOKIE_ERROR',
      '未找到所选浏览器的 Cookie 数据库，请确认浏览器已安装且登录过 YouTube，或选择其他浏览器',
      { stderr: tail(stderr) },
    );
  }
  if (text.includes('does not look like a netscape format cookies file')) {
    return new AppError(
      'COOKIE_ERROR',
      'Cookie 文件不是 yt-dlp 支持的 Netscape 格式，请重新导出后再配置',
      { stderr: tail(stderr) },
    );
  }

  return null;
}

/**
 * 将 yt-dlp stderr 翻译为对应的 AppError。
 *
 * @param stderr yt-dlp 进程的 stderr 输出
 * @param context 错误上下文描述（如 "解析视频失败"），用于兜底错误消息
 * @returns 匹配到的 AppError 实例
 */
export function translateYtDlpError(stderr: string, context: string, stage?: 'resolve'): AppError {
  const text = stderr.toLowerCase();
  const cookieError = translateCookieError(stderr);
  if (cookieError) return cookieError;

  if (/requested formats? (?:is|are) not available/.test(text)) {
    if (stage === 'resolve') {
      return new AppError('NO_PLAYABLE_FORMATS', '解析时未取得可用的音频或视频格式', { stderr: tail(stderr) });
    }
    return new AppError('FORMAT_UNAVAILABLE', '原选定画质或音频格式在当前登录身份/客户端下不可用，请重新解析后选择；不会自动降低画质', {
      stderr: tail(stderr),
    });
  }
  if (text.includes('video unavailable') || text.includes('private video')) {
    return new AppError('VIDEO_UNAVAILABLE', '视频不可用（已删除/私有/地区限制）', {
      stderr: tail(stderr),
    });
  }
  if (text.includes('the playlist does not exist') || (text.includes('playlist') && text.includes('unavailable'))) {
    return new AppError('PLAYLIST_UNAVAILABLE', '播放列表不存在或无访问权限', {
      stderr: tail(stderr),
    });
  }
  // YouTube 机器人验证：需要浏览器 Cookie 证明非机器人
  if (text.includes('sign in to confirm') || text.includes('not a bot')) {
    return new AppError('RATE_LIMITED', 'YouTube 要求进行人机验证，请在设置页面配置浏览器 Cookie 后重试', {
      loginRequired: true,
      stderr: tail(stderr),
    });
  }
  if (text.includes('http error 429') || text.includes('too many requests')) {
    return new AppError('RATE_LIMITED', '请求过于频繁，触发了 YouTube 风控，请稍后重试或配置 Cookie', {
      stderr: tail(stderr),
    });
  }
  if (text.includes('no space left')) {
    return new AppError('DISK_FULL', '磁盘空间不足', {
      stderr: tail(stderr),
    });
  }
  if (/\bhttp(?:\s+error)?\s*[:=]?\s*403\b|\b403\s*:\s*forbidden\b/.test(text)) {
    return new AppError('DOWNLOAD_FAILED', 'YouTube 拒绝媒体或页面访问（HTTP 403），请重新解析后重试；仍失败时更新 Cookie 并检查下载引擎', {
      stderr: tail(stderr),
    });
  }
  if (
    text.includes('name or service not known') ||
    text.includes('temporary failure in name resolution') ||
    isTransportFailure(stderr) ||
    text.includes('timed out') ||
    text.includes('unable to download')
  ) {
    return new AppError('NETWORK_ERROR', '网络连接失败（请检查代理设置）', {
      stderr: tail(stderr),
    });
  }
  if (text.includes('subtitles') && text.includes('not available')) {
    return new AppError('NOT_FOUND', '该视频没有指定语言的字幕', {
      stderr: tail(stderr),
    });
  }

  // 兜底摘要跟随 message 落库；不能把含凭据/签名 URL 的原始 stderr 写入日志。
  return new AppError('UNKNOWN', unknownErrorMessage(stderr, context), {
    stderr: tail(stderr),
  });
}

/**
 * 下载场景的错误翻译（与通用翻译的区别：下载失败时有专门的 DOWNLOAD_FAILED 兜底）。
 *
 * @param stderr yt-dlp 进程的 stderr 输出
 * @param title 视频标题，用于错误消息
 * @returns 匹配到的 AppError 实例
 */
export function translateDownloadError(stderr: string, title: string): AppError {
  const recognized = translateYtDlpError(stderr, `下载失败: ${title}`);
  if (recognized.code !== 'UNKNOWN') return recognized;

  return new AppError('DOWNLOAD_FAILED', recognized.message, {
    stderr: tail(stderr),
  });
}
