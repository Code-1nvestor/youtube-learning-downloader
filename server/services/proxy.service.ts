import type { AppSettings, ProxyProfile } from '../types/settings.ts';
import type { NetworkProxyStatus, ProxyProbeResult } from '../types/runtime.ts';
import { AppError } from '../types/errors.ts';
import { probeProxyProfile, probeProxyTcp, type ProfileProbe, type TcpProbe } from '../core/proxy-probe.ts';

type ProxySettings = Pick<AppSettings, 'proxyMode' | 'proxyUrl' | 'proxyProfiles' | 'selectedProxyProfileId'>;
interface ProxyServiceOptions {
  getSettings: () => ProxySettings;
  probe?: ProfileProbe;
  tcpProbe?: TcpProbe;
  now?: () => number;
  cacheMs?: number;
  log?: (message: string) => void;
}
interface StoredStatus { key: string; at: number; status: NetworkProxyStatus }

/** Resolve one route per operation; retain only a bounded successful probe cache. */
export class ProxyService {
  private last?: StoredStatus;
  private cache?: StoredStatus;
  private pending?: { key: string; force: boolean; promise: Promise<NetworkProxyStatus> };
  private selectedKey?: string;
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  constructor(private readonly options: ProxyServiceOptions) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? console.log;
  }

  private snapshot(): ProxySettings {
    const settings = this.options.getSettings();
    return {
      proxyMode: settings.proxyMode, proxyUrl: settings.proxyUrl,
      selectedProxyProfileId: settings.selectedProxyProfileId,
      proxyProfiles: settings.proxyProfiles.map(profile => ({ ...profile })),
    };
  }

  async resolve(force = false): Promise<NetworkProxyStatus> {
    const settings = this.snapshot();
    const key = JSON.stringify(settings);
    if (this.pending?.key === key) {
      if (!force || this.pending.force) return structuredClone(await this.pending.promise);
      // A forced refresh must not be satisfied by a pending cache-only TCP check.
      try { await this.pending.promise; } catch { /* Retry the full check below. */ }
      return this.resolve(true);
    }
    const promise = this.resolveSettings(settings, key, force);
    this.pending = { key, promise, force };
    try { return structuredClone(await promise); }
    finally { if (this.pending?.promise === promise) this.pending = undefined; }
  }

  private async resolveSettings(settings: ProxySettings, key: string, force: boolean): Promise<NetworkProxyStatus> {
    const mode = settings.proxyMode;
    if (mode === 'manual') {
      const profile = settings.proxyProfiles.find(item => item.id === settings.selectedProxyProfileId);
      if (!profile?.url) return this.fail(key, { mode, source: mode, url: '', available: false,
        message: '代理不可用：手动指定的档位不存在，请重新选择。' });
      const status: NetworkProxyStatus = {
        mode, source: mode, url: profile.url, available: true,
        profileId: profile.id, profileName: profile.name, message: '手动指定，未执行探测；以实际请求结果为准。',
      };
      this.publish(key, status);
      return status;
    }

    const cached = this.cache;
    if (!force && cached?.key === key && this.now() - cached.at < (this.options.cacheMs ?? 60_000)) {
      // Exit checks are cached; a local proxy closing must still be noticed immediately.
      if (!cached.status.url || (await (this.options.tcpProbe ?? probeProxyTcp)(cached.status.url)).ok) {
        const status = { ...cached.status, cached: true };
        this.publish(key, status);
        return status;
      }
      this.cache = undefined;
      this.log('[proxy] 缓存档位 TCP 连接失败，出口不可达；重新探测其它档位');
    }

    const started = this.now();
    const checks: ProxyProbeResult[] = [];
    const profiles: ProxyProfile[] = mode === 'direct'
      ? [{ id: 'direct', name: '直连', url: '' }]
      : settings.proxyProfiles.filter(profile => profile.url !== '');
    for (const profile of profiles) {
      let check: ProxyProbeResult;
      try { check = await (this.options.probe ?? probeProxyProfile)(profile); }
      catch {
        check = { profileId: profile.id, profileName: profile.name, url: profile.url,
          tcp: 'failed', exit: 'failed', reason: '代理探测未完成，请重试', elapsedMs: 0 };
      }
      checks.push(check);
      if (check.exit === 'passed' && (check.tcp === 'passed' || !profile.url)) {
        const status: NetworkProxyStatus = {
          mode, source: mode, url: profile.url, available: true,
          profileId: profile.id, profileName: profile.name,
          testedAt: new Date(this.now()).toISOString(), elapsedMs: this.now() - started,
          checks, cached: false,
        };
        this.publish(key, status, true);
        return status;
      }
      this.log(`[proxy] 档位不可用: ${profile.name} (${profile.url || '直连'}) - TCP: ${check.tcp}; 出口: ${check.exit === 'skipped' ? '不可达（未执行）' : check.exit}; ${check.reason ?? '探测失败'}`);
    }
    return this.fail(key, {
      mode, source: mode, url: '', available: false, checks, cached: false,
      testedAt: new Date(this.now()).toISOString(), elapsedMs: this.now() - started,
      message: mode === 'direct'
        ? '直连不可用：无法直接连接 YouTube，请启动代理软件并选择代理档位。'
        : '所有代理档位均不可用，请检查代理软件是否启动，或检查档位地址；未自动改为直连。',
    });
  }

  private publish(key: string, status: NetworkProxyStatus, cache = false): void {
    // A completed old request cannot overwrite status for newly saved settings.
    if (JSON.stringify(this.snapshot()) !== key) return;
    const stored = { key, at: this.now(), status: structuredClone(status) };
    this.last = stored;
    if (cache) this.cache = stored;
    if (status.available) {
      const selectedKey = `${status.mode}:${status.profileId}:${status.url}`;
      if (selectedKey !== this.selectedKey) {
        const label = status.mode === 'auto' ? '自动切换' : status.mode === 'manual' ? '手动指定（不探测）' : '选择直连';
        this.log(`[proxy] ${label}: ${status.profileName} (${status.url || '直连'})${status.elapsedMs === undefined ? '' : `，探测耗时 ${status.elapsedMs}ms`}`);
        this.selectedKey = selectedKey;
      }
    }
  }

  private fail(key: string, status: NetworkProxyStatus): never {
    if (this.cache?.key === key) this.cache = undefined;
    this.publish(key, status);
    this.log(`[proxy] ${status.message}`);
    throw new AppError('NETWORK_ERROR', status.message ?? '代理不可用', { proxy: status });
  }

  /** Execution failures invalidate the cache; the next operation probes again. */
  reportFailure(url: string, error: AppError): void {
    if (this.cache?.status.url === url) this.cache = undefined;
    if (this.last?.status.url === url) {
      this.last = { ...this.last, status: { ...this.last.status, available: false, cached: false, message: error.message } };
    }
    this.log(`[proxy] 代理不可用: ${url || '直连'}；${error.message}`);
  }

  async getStatus(force = false): Promise<NetworkProxyStatus> {
    const key = JSON.stringify(this.snapshot());
    if (!force && this.last?.key === key && this.now() - this.last.at < (this.options.cacheMs ?? 60_000)) {
      return structuredClone(this.last.status);
    }
    try { return await this.resolve(force); }
    catch (error) {
      if (error instanceof AppError && error.details && typeof error.details === 'object' && 'proxy' in error.details) {
        return structuredClone(error.details.proxy as NetworkProxyStatus);
      }
      throw error;
    }
  }
}

