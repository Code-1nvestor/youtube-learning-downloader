import assert from 'node:assert/strict';
import fs from 'node:fs';
import http, { type ClientRequest, type Server } from 'node:http';
import type { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.ts';
import type { AppConfig } from '../server/config.ts';
import { probeProxyProfile, probeProxyTcp } from '../server/core/proxy-probe.ts';
import { YtDlpService } from '../server/core/yt-dlp.service.ts';
import { initDatabase, type DbContext } from '../server/db/database.ts';
import { ProxyService } from '../server/services/proxy.service.ts';
import { SettingsService } from '../server/services/settings.service.ts';
import type { ProxyMode, ProxyProfile } from '../server/types/settings.ts';
import type { ProxyProbeResult } from '../server/types/runtime.ts';

const VIDEO_URL = 'https://www.youtube.com/watch?v=BaW_jenozKc';
const CLASH_URL = 'http://127.0.0.1:7890';
const V2RAY_URL = 'http://127.0.0.1:10808';
const PROFILES: ProxyProfile[] = [
  { id: 'clash', name: 'Clash', url: CLASH_URL },
  { id: 'v2rayn', name: 'v2rayN', url: V2RAY_URL },
  { id: 'direct', name: '直连', url: '' },
];

interface ResolvePayload {
  success: boolean;
  data?: { videos: Array<{ id: string; title: string }> };
  error?: { code: string; message: string };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing loopback listener');
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

/** Real HTTP/router/services; profile probes and yt-dlp output are controlled fixtures. */
async function createHarness(options: {
  mode?: ProxyMode;
  available?: Set<string>;
  failTransport?: boolean;
} = {}) {
  const available = options.available ?? new Set<string>();
  const settings = {
    proxyMode: options.mode ?? 'auto', proxyUrl: CLASH_URL,
    selectedProxyProfileId: options.mode === 'direct' ? 'direct' : 'clash',
    proxyProfiles: PROFILES.map(profile => ({ ...profile })),
  };
  const logs: string[] = [];
  const probes: string[] = [];
  const tcpChecks: string[] = [];
  const executions: Array<{ args: string[]; env?: NodeJS.ProcessEnv }> = [];
  const proxy = new ProxyService({
    getSettings: () => settings,
    log: message => { logs.push(message); },
    tcpProbe: async url => { tcpChecks.push(url); return { ok: available.has(url) }; },
    probe: async profile => {
      probes.push(profile.url);
      const active = available.has(profile.url);
      return {
        profileId: profile.id, profileName: profile.name, url: profile.url,
        tcp: profile.url ? (active ? 'passed' : 'failed') : 'skipped',
        exit: active ? 'passed' : 'skipped', elapsedMs: 1,
        ...(!active ? { reason: '端口无监听；出口不可达（TCP 失败，未发送出口请求）' } : {}),
      } satisfies ProxyProbeResult;
    },
  });
  const ytDlp = new YtDlpService({
    getProxyUrl: async () => (await proxy.resolve()).url,
    onProxyFailure: (url, error) => proxy.reportFailure(url, error),
    runProcess: async (_command, args, runOptions) => {
      executions.push({ args, env: runOptions?.env });
      return options.failTransport
        ? { stdout: '', stderr: 'ERROR: Unable to download webpage: [WinError 10061] Connection refused', exitCode: 1, durationMs: 1 }
        : { stdout: JSON.stringify({ id: 'BaW_jenozKc', title: 'fixture parsed video', formats: [] }), stderr: '', exitCode: 0, durationMs: 1 };
    },
  });
  const config: AppConfig = {
    port: 0, ytDlpBinary: 'fixture-yt-dlp', denoBinary: 'fixture-deno', ffmpegBinary: 'fixture-ffmpeg',
    resolveTimeoutMs: 1000, downloadPath: os.tmpdir(), maxConcurrent: 1, maxRetries: 0,
    namingTemplate: '{title}.{ext}', proxyMode: 'auto', proxyUrl: '',
    dbPath: path.join(os.tmpdir(), 'unused-proxy-acceptance.db'), isDev: false,
    webDistPath: path.join(os.tmpdir(), 'unused-proxy-acceptance-client'),
    appDataPath: os.tmpdir(), resourcePath: os.tmpdir(),
  };
  // The other production routers are registered but never requested in this fixture.
  const unusedDependency = {} as never;
  const app = createApp(config, ytDlp, unusedDependency, unusedDependency, unusedDependency,
    unusedDependency, unusedDependency, unusedDependency, unusedDependency,
    { ytDlp: { available: true }, deno: { available: true }, ffmpeg: { available: true } },
    unusedDependency, 'fixture-token', proxy);
  const server = http.createServer(app);
  const baseUrl = await listen(server);
  return {
    available, proxy, probes, tcpChecks, logs, executions,
    async request() {
      const response = await fetch(`${baseUrl}/api/resolve?url=${encodeURIComponent(VIDEO_URL)}`, {
        signal: AbortSignal.timeout(5000),
      });
      return { status: response.status, body: await response.json() as ResolvePayload };
    },
    close: () => closeServer(server),
  };
}

test('acceptance 1: auto selects simulated Clash 7890 through the production HTTP resolve route', async () => {
  const harness = await createHarness({ available: new Set([CLASH_URL]) });
  try {
    const result = await harness.request();
    const args = harness.executions[0]?.args ?? [];
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(result.body.data?.videos[0]?.title, 'fixture parsed video');
    assert.deepEqual(harness.probes, [CLASH_URL]);
    assert.equal(harness.executions.length, 1);
    assert.deepEqual(args.slice(args.indexOf('--proxy'), args.indexOf('--proxy') + 2), ['--proxy', CLASH_URL]);
    assert.ok(harness.logs.some(message => /自动切换: Clash/.test(message) && message.includes(CLASH_URL)));
    assert.equal((await harness.proxy.getStatus()).profileId, 'clash');
  } finally { await harness.close(); }
});

test('acceptance 2: auto skips closed simulated Clash and selects v2rayN 10808', async () => {
  const harness = await createHarness({ available: new Set([V2RAY_URL]) });
  try {
    const result = await harness.request();
    const args = harness.executions[0]?.args ?? [];
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.deepEqual(harness.probes, [CLASH_URL, V2RAY_URL]);
    assert.equal(harness.executions.length, 1);
    assert.equal(args[args.indexOf('--proxy') + 1], V2RAY_URL);
    assert.ok(harness.logs.some(message => /档位不可用: Clash.*TCP: failed.*出口: 不可达/.test(message)));
    assert.ok(harness.logs.some(message => /自动切换: v2rayN/.test(message) && message.includes(V2RAY_URL)));
    assert.equal((await harness.proxy.getStatus()).profileId, 'v2rayn');
  } finally { await harness.close(); }
});

test('acceptance 3: both simulated ports closed returns HTTP 502 with both probe outcomes before yt-dlp runs', async () => {
  const harness = await createHarness();
  try {
    const result = await harness.request();
    assert.equal(result.status, 502);
    assert.equal(result.body.success, false);
    assert.equal(result.body.error?.code, 'NETWORK_ERROR');
    assert.match(result.body.error?.message ?? '', /所有代理档位均不可用.*代理软件是否启动/);
    assert.deepEqual(harness.probes, [CLASH_URL, V2RAY_URL]);
    assert.equal(harness.executions.length, 0);
    assert.ok(harness.logs.some(message => /Clash.*TCP: failed.*出口: 不可达.*端口无监听/.test(message)));
    assert.ok(harness.logs.some(message => /v2rayN.*TCP: failed.*出口: 不可达.*端口无监听/.test(message)));
    assert.equal((await harness.proxy.getStatus()).available, false);
  } finally { await harness.close(); }
});

test('acceptance 4: legacy SQLite proxyUrl migrates once and survives a closed database restart', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-proxy-acceptance-migration-'));
  const databasePath = path.join(root, 'legacy.db');
  let db: DbContext | undefined;
  const defaults = {
    downloadPath: path.join(root, 'downloads'), maxConcurrent: 1, maxRetries: 2,
    namingTemplate: '{title}.{ext}', proxyMode: 'auto' as const, proxyUrl: '',
  };
  try {
    db = initDatabase(databasePath);
    db.stmts.upsertSetting.run('proxyUrl', JSON.stringify(V2RAY_URL), new Date().toISOString());
    db.stmts.upsertSetting.run('maxRetries', JSON.stringify(1), new Date().toISOString());
    const migrated = new SettingsService(defaults, db).getSettings();
    assert.equal(migrated.proxyMode, 'auto');
    assert.equal(migrated.proxyUrl, V2RAY_URL);
    assert.equal(migrated.selectedProxyProfileId, 'default');
    assert.deepEqual(migrated.proxyProfiles.find(profile => profile.id === 'default'), { id: 'default', name: '默认', url: V2RAY_URL });
    assert.equal(migrated.proxyProfiles.filter(profile => profile.url === V2RAY_URL).length, 1);
    assert.equal(migrated.maxRetries, 1);
    const persisted = db.db.prepare("SELECT value FROM app_settings WHERE key = 'proxyProfiles'").get() as { value: string };
    assert.deepEqual(JSON.parse(persisted.value), migrated.proxyProfiles);
    db.close();
    db = initDatabase(databasePath);
    const restarted = new SettingsService(defaults, db).getSettings();
    assert.deepEqual(restarted, migrated);
    assert.equal(new Set(restarted.proxyProfiles.map(profile => profile.id)).size, restarted.proxyProfiles.length);
    assert.equal(new Set(restarted.proxyProfiles.map(profile => profile.url)).size, restarted.proxyProfiles.length);
    assert.equal(restarted.proxyProfiles.filter(profile => profile.id === 'direct').length, 1);
    const rows = db.db.prepare("SELECT key FROM app_settings WHERE key IN ('proxyMode','proxyUrl','proxyProfiles','selectedProxyProfileId')").all();
    assert.equal(rows.length, 4);
  } finally {
    db?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance 5: manual performs no probes and returns explicit HTTP 502 for actual runner transport failure', async () => {
  const harness = await createHarness({ mode: 'manual', failTransport: true });
  try {
    const result = await harness.request();
    const args = harness.executions[0]?.args ?? [];
    assert.equal(result.status, 502);
    assert.equal(result.body.error?.code, 'NETWORK_ERROR');
    assert.match(result.body.error?.message ?? '', /代理不可用.*检查代理软件是否启动或切换档位/);
    assert.deepEqual(harness.probes, []);
    assert.deepEqual(harness.tcpChecks, []);
    assert.equal(harness.executions.length, 1);
    assert.equal(args[args.indexOf('--proxy') + 1], CLASH_URL);
    assert.ok(harness.logs.some(message => /手动指定（不探测）/.test(message)));
    assert.ok(harness.logs.some(message => /代理不可用/.test(message) && message.includes(CLASH_URL)));
    assert.equal((await harness.proxy.getStatus()).available, false);
  } finally { await harness.close(); }
});

test('acceptance 6: verified direct profile omits yt-dlp --proxy and blocks inherited/system proxy through environment', async () => {
  const harness = await createHarness({ mode: 'direct', available: new Set(['']) });
  try {
    const result = await harness.request();
    const execution = harness.executions[0];
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.deepEqual(harness.probes, ['']);
    assert.deepEqual(harness.tcpChecks, []);
    assert.equal(harness.executions.length, 1);
    assert.equal(execution?.args.includes('--proxy'), false);
    assert.equal(execution?.args.includes('--ignore-config'), true);
    assert.equal(execution?.env?.no_proxy, '*');
    assert.deepEqual(Object.keys(execution?.env ?? {}).filter(key => /_proxy$/i.test(key)), ['no_proxy']);
    assert.equal((await harness.proxy.getStatus()).profileId, 'direct');
    assert.ok(harness.logs.some(message => /选择直连/.test(message)));
  } finally { await harness.close(); }
});

test('a closed cached port triggers a new selection on the next HTTP request without waiting 60 seconds', async () => {
  const harness = await createHarness({ available: new Set([CLASH_URL]) });
  try {
    assert.equal((await harness.request()).status, 200);
    harness.available.delete(CLASH_URL);
    harness.available.add(V2RAY_URL);
    assert.equal((await harness.request()).status, 200);
    assert.deepEqual(harness.tcpChecks, [CLASH_URL]);
    assert.deepEqual(harness.probes, [CLASH_URL, CLASH_URL, V2RAY_URL]);
    assert.equal(harness.executions.length, 2);
    const args = harness.executions[1]?.args ?? [];
    assert.equal(args[args.indexOf('--proxy') + 1], V2RAY_URL);
    assert.ok(harness.logs.some(message => /缓存档位 TCP 连接失败/.test(message)));
    assert.ok(harness.logs.some(message => /自动切换: v2rayN/.test(message)));
  } finally { await harness.close(); }
});

test('real loopback TCP and system curl verify a local HTTP proxy, direct exit, and a closed-port gate', async () => {
  const sockets = new Set<Socket>();
  const requests = new Set<ClientRequest>();
  const targetRequests: Array<{ method?: string; url?: string }> = [];
  const proxyRequests: Array<{ method?: string; url?: string }> = [];
  const target = http.createServer((request, response) => {
    targetRequests.push({ method: request.method, url: request.url });
    response.writeHead(204, { connection: 'close' });
    response.end();
  });
  let targetUrl = '';
  const proxy = http.createServer((request, response) => {
    proxyRequests.push({ method: request.method, url: request.url });
    if (request.method !== 'HEAD' || request.url !== targetUrl) {
      response.writeHead(400); response.end(); return;
    }
    const forwarded = http.request(targetUrl, { method: 'HEAD', headers: { connection: 'close' } }, upstream => {
      response.writeHead(upstream.statusCode ?? 502, { connection: 'close' });
      upstream.on('end', () => response.end());
      upstream.resume();
    });
    requests.add(forwarded);
    forwarded.once('close', () => requests.delete(forwarded));
    forwarded.once('error', () => { response.writeHead(502); response.end(); });
    forwarded.end();
  });
  for (const server of [target, proxy]) server.on('connection', socket => {
    sockets.add(socket); socket.once('close', () => sockets.delete(socket));
  });
  try {
    targetUrl = `${await listen(target)}/generate_204`;
    const proxyUrl = await listen(proxy);
    assert.equal((await probeProxyTcp(proxyUrl)).ok, true);
    const proxied = await probeProxyProfile({ id: 'local-proxy', name: '本地隔离代理', url: proxyUrl }, { targetUrl });
    assert.equal(proxied.tcp, 'passed');
    assert.equal(proxied.exit, 'passed');
    assert.equal(proxyRequests.length, 1);
    assert.deepEqual(proxyRequests[0], { method: 'HEAD', url: targetUrl });
    assert.deepEqual(targetRequests[0], { method: 'HEAD', url: '/generate_204' });
    const direct = await probeProxyProfile({ id: 'direct', name: '直连', url: '' }, { targetUrl });
    assert.equal(direct.tcp, 'skipped');
    assert.equal(direct.exit, 'passed');
    assert.equal(proxyRequests.length, 1);
    assert.equal(targetRequests.length, 2);
    await closeServer(proxy);
    const closed = await probeProxyProfile({ id: 'local-proxy', name: '已关闭隔离代理', url: proxyUrl }, { targetUrl });
    assert.equal(closed.tcp, 'failed');
    assert.equal(closed.exit, 'skipped');
    assert.match(closed.reason ?? '', /端口无监听.*未发送出口请求/);
    assert.equal(targetRequests.length, 2);
  } finally {
    for (const request of requests) request.destroy();
    for (const socket of sockets) socket.destroy();
    await closeServer(proxy);
    await closeServer(target);
  }
});
