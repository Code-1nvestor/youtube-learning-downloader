import net from 'node:net';
import path from 'node:path';
import { BinaryNotFoundError, runProcess } from './process.ts';
import type { ProxyProfile } from '../types/settings.ts';
import type { ProxyProbeResult } from '../types/runtime.ts';

export interface TcpProbeResult { ok: boolean; reason?: string }
export type TcpProbe = (proxyUrl: string) => Promise<TcpProbeResult>;
export type ProfileProbe = (profile: ProxyProfile) => Promise<ProxyProbeResult>;

function proxyPort(url: URL): number {
  return Number(url.port || (url.protocol === 'https:' ? 443 : url.protocol.startsWith('socks') ? 1080 : 80));
}

/** A short, bounded connection check; no application data or credentials are sent. */
export async function probeProxyTcp(proxyUrl: string, timeoutMs = 600): Promise<TcpProbeResult> {
  let url: URL;
  try { url = new URL(proxyUrl); } catch { return { ok: false, reason: '代理地址无效' }; }
  const port = proxyPort(url);
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: url.hostname.replace(/^\[|\]$/g, ''), port });
    let settled = false;
    const finish = (result: TcpProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'TCP 连接超时' }), timeoutMs);
    socket.once('connect', () => finish({ ok: true }));
    socket.once('error', (error: NodeJS.ErrnoException) => finish({
      ok: false,
      reason: error.code === 'ECONNREFUSED' ? '端口无监听' : 'TCP 连接失败',
    }));
  });
}

interface ProbeOptions {
  tcpProbe?: TcpProbe;
  runProcess?: typeof runProcess;
  curlBinary?: string;
  /** Injected only by local tests; production always uses the YouTube endpoint. */
  targetUrl?: string;
}

/** TCP first, then a certificate-verified HEAD through exactly the selected route. */
export async function probeProxyProfile(profile: ProxyProfile, options: ProbeOptions = {}): Promise<ProxyProbeResult> {
  const started = Date.now();
  const result: ProxyProbeResult = {
    profileId: profile.id, profileName: profile.name, url: profile.url,
    tcp: profile.url ? 'failed' : 'skipped', exit: 'skipped', elapsedMs: 0,
  };
  if (profile.url) {
    const tcp = await (options.tcpProbe ?? probeProxyTcp)(profile.url);
    if (!tcp.ok) return { ...result, reason: `${tcp.reason ?? 'TCP 连接失败'}；出口不可达（TCP 失败，未发送出口请求）`, elapsedMs: Date.now() - started };
    result.tcp = 'passed';
  }
  const binary = options.curlBinary ?? (process.platform === 'win32'
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe') : 'curl');
  try {
    // curl otherwise defaults even an HTTP proxy to 1080; match TCP/URL semantics explicitly.
    const proxyUrl = profile.url ? new URL(profile.url) : undefined;
    const curlProxy = proxyUrl ? `${proxyUrl.protocol}//${proxyUrl.hostname}:${proxyPort(proxyUrl)}` : '';
    const response = await (options.runProcess ?? runProcess)(binary, [
      '--disable', '--silent', '--show-error', '--head',
      '--output', process.platform === 'win32' ? 'NUL' : '/dev/null',
      '--write-out', '%{http_code}', '--connect-timeout', '2', '--max-time', '3',
      '--proxy', curlProxy, '--noproxy', profile.url ? '' : '*',
      '--url', options.targetUrl ?? 'https://www.youtube.com/generate_204',
    ], { timeoutMs: 4_000, maxOutputBytes: 8_192 });
    const status = response.stdout.trim();
    result.exit = response.exitCode === 0 && status === '204' ? 'passed' : 'failed';
    if (result.exit === 'failed') {
      result.reason = response.exitCode === 28 ? 'YouTube 出口验证超时（3 秒）'
        : response.exitCode === 60 ? 'YouTube 出口证书校验失败'
          : response.exitCode !== 0 ? `YouTube 出口连接失败（curl ${response.exitCode}）`
            : `YouTube 出口未返回 204（HTTP ${/^\d{3}$/.test(status) ? status : '未知'}）`;
    }
  } catch (error) {
    result.exit = 'failed';
    result.reason = error instanceof BinaryNotFoundError
      ? '未找到系统 curl，无法完成出口验证；请检查系统组件或使用手动档位'
      : 'YouTube 出口验证未完成或超时';
  }
  return { ...result, elapsedMs: Date.now() - started };
}
