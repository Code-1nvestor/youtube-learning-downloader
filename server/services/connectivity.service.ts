import type { YtDlpService } from '../core/yt-dlp.service.ts';
import type { CookieService } from './cookie.service.ts';
import type { SettingsService } from './settings.service.ts';
import { AppError, isAppError, type ErrorCode } from '../types/errors.ts';
import type { ConnectivityStatus, NetworkProxyStatus } from '../types/runtime.ts';
import type { CookieStatus } from '../types/auth.ts';

const OFFICIAL_TEST_VIDEO = 'https://www.youtube.com/watch?v=YE7VzlLtp-4';

export class ConnectivityService {
  private running = false;

  constructor(
    private readonly ytDlpService: YtDlpService,
    private readonly settingsService: SettingsService,
    private readonly cookieService: CookieService,
    private readonly getProxyStatus?: () => Promise<NetworkProxyStatus>,
  ) {}

  async testYouTube(): Promise<ConnectivityStatus> {
    if (this.running) {
      throw new AppError('INVALID_PARAM', '连接测试正在进行，请稍候');
    }
    this.running = true;
    const startedAt = Date.now();
    const settings = this.settingsService.getSettings();
    const mode = settings.proxyMode ?? (settings.proxyUrl ? 'manual' : 'direct');
    let proxy: NetworkProxyStatus = {
      mode, source: mode, url: mode === 'manual' ? settings.proxyUrl : '', available: mode !== 'auto',
    };
    try {
      if (this.getProxyStatus) proxy = await this.getProxyStatus();
      if (!proxy.available) throw new AppError('NETWORK_ERROR', proxy.message ?? '代理不可用，请检查代理软件是否启动。');
      const cookieConfigured = this.cookieService.getStatus().configured;
      const result = await this.ytDlpService.resolve(
        OFFICIAL_TEST_VIDEO,
        cookieConfigured ? 'cookie' : 'anonymous',
        this.getProxyStatus ? proxy.url : undefined,
      );
      this.cookieService.recordVerification(true);
      return this.makeStatus(true, 'OK', '连接成功，可以解析 YouTube', startedAt, proxy, {
        videoTitle: result.videos[0]?.title ?? result.title,
      });
    } catch (error) {
      if (!isAppError(error)) throw error;
      this.cookieService.recordVerification(false, error.code === 'COOKIE_ERROR' || error.code === 'RATE_LIMITED');
      const cookieStatus = this.cookieService.getStatus();
      return this.makeStatus(false, error.code, error.message, startedAt, proxy, {
        recommendation: recommendationFor(error.code, cookieStatus),
      });
    } finally {
      this.running = false;
    }
  }

  private makeStatus(
    ok: boolean,
    code: ConnectivityStatus['code'],
    message: string,
    startedAt: number,
    proxy: NetworkProxyStatus,
    extra: Pick<ConnectivityStatus, 'recommendation' | 'videoTitle'>,
  ): ConnectivityStatus {
    return {
      ok,
      code,
      message,
      testedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      proxyConfigured: proxy.available && proxy.url.length > 0,
      proxyMode: proxy.mode,
      proxySource: proxy.source,
      effectiveProxyUrl: proxy.url,
      ...(proxy.message ? { proxyMessage: proxy.message } : {}),
      cookieConfigured: this.cookieService.getStatus().configured,
      ...(extra.recommendation ? { recommendation: extra.recommendation } : {}),
      ...(extra.videoTitle ? { videoTitle: extra.videoTitle } : {}),
    };
  }
}

function recommendationFor(code: ErrorCode, cookieStatus: CookieStatus): string {
  switch (code) {
    case 'RATE_LIMITED':
      if (cookieStatus.source === 'managed') {
        return '专用登录状态可能已失效；请在 Cookie 设置中重新打开专用 Chrome 登录窗口。';
      }
      if (cookieStatus.source === 'snapshot') {
        return 'Chrome Cookie 快照可能已失效；请完全关闭 Chrome，在 Cookie 设置中刷新快照后重新测试。';
      }
      if (cookieStatus.source === 'browser') {
        return `已选择 ${cookieStatus.browser ?? '浏览器'} Cookie，但 YouTube 仍要求验证；请完全关闭该浏览器后重试，仍失败时可改用最新导出的 Cookie 文件。`;
      }
      if (cookieStatus.source === 'file') {
        return '已导入 Cookie 文件，但 YouTube 仍要求验证；该文件可能已失效，请重新登录 YouTube 后导出最新 Cookie。';
      }
      return '网络已到达 YouTube，但对方要求验证身份；请配置 Cookie 后重试。';
    case 'COOKIE_ERROR':
      if (cookieStatus.source === 'managed') {
        return '专用登录验证失败；请重新打开专用 Chrome 登录窗口并确认 YouTube 已登录。';
      }
      if (cookieStatus.source === 'snapshot') {
        return 'Chrome Cookie 快照验证失败；请完全关闭 Chrome 后刷新，失败时仍会保留上一份快照。';
      }
      if (cookieStatus.source === 'browser') {
        return '请完全关闭所选浏览器后重试；仍失败时选择 Firefox，或改用最新导出的 Cookie 文件。';
      }
      if (cookieStatus.source === 'file') {
        return '请重新登录 YouTube，导出 Netscape 格式的最新 Cookie 文件后重新配置。';
      }
      return '请在 Cookie 设置中重新选择浏览器或导入 Netscape 格式的 Cookie 文件。';
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
      return '请检查本机网络、防火墙或代理地址，然后重新测试。';
    case 'YT_DLP_MISSING':
    case 'YT_DLP_OUTDATED':
      return '请先在设置页检查或更新 yt-dlp。';
    default:
      return '请根据错误信息处理；持续失败时可打开日志目录。';
  }
}
