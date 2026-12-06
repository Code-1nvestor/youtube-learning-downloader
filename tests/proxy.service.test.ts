import assert from 'node:assert/strict';
import test from 'node:test';
import { ProxyService } from '../server/services/proxy.service.ts';
import { normalizeProxySettings } from '../server/core/proxy-settings.ts';
import type { ProxyProbeResult } from '../server/types/runtime.ts';
import type { ProxyProfile } from '../server/types/settings.ts';
import { AppError } from '../server/types/errors.ts';

const clash = { id: 'clash', name: 'Clash', url: 'http://127.0.0.1:7890' };
const v2rayn = { id: 'v2rayn', name: 'v2rayN', url: 'http://127.0.0.1:10808' };
const settings = () => normalizeProxySettings({ proxyMode: 'auto', proxyProfiles: [clash, v2rayn], selectedProxyProfileId: clash.id });
const passed = (profile: ProxyProfile): ProxyProbeResult => ({
  profileId: profile.id, profileName: profile.name, url: profile.url,
  tcp: profile.url ? 'passed' : 'skipped', exit: 'passed', elapsedMs: 1,
});
const failed = (profile: ProxyProfile): ProxyProbeResult => ({
  ...passed(profile), tcp: 'failed', exit: 'skipped', reason: '端口无监听；出口不可达（TCP 失败，未发送出口请求）',
});

test('auto uses ordered successful profiles and never silently chooses the built-in direct profile', async () => {
  const logs: string[] = [];
  const tried: string[] = [];
  const service = new ProxyService({ getSettings: settings, log: line => logs.push(line),
    probe: async profile => { tried.push(profile.id); return profile.id === 'clash' ? failed(profile) : passed(profile); } });
  const result = await service.resolve();
  assert.equal(result.url, v2rayn.url);
  assert.equal(result.profileName, 'v2rayN');
  assert.deepEqual(tried, ['clash', 'v2rayn']);
  assert.match(logs.join('\n'), /自动切换: v2rayN/);
  assert.match(logs.join('\n'), /Clash.*TCP: failed.*出口: 不可达/);
});

test('a listening port without a working YouTube exit is not considered available', async () => {
  const service = new ProxyService({ getSettings: settings, log: () => {},
    probe: async profile => profile.id === 'clash'
      ? { ...passed(profile), exit: 'failed', reason: 'YouTube 出口验证超时' } : passed(profile) });
  const result = await service.resolve();
  assert.equal(result.profileId, 'v2rayn');
  assert.equal(result.checks?.[0]?.tcp, 'passed');
  assert.equal(result.checks?.[0]?.exit, 'failed');
});

test('all failed profiles produce an actionable error and log both stages', async () => {
  const logs: string[] = [];
  const service = new ProxyService({ getSettings: settings, log: line => logs.push(line), probe: async profile => failed(profile) });
  await assert.rejects(service.resolve(), (error: unknown) => error instanceof AppError
    && error.code === 'NETWORK_ERROR' && /所有代理档位均不可用/.test(error.message));
  const status = await service.getStatus();
  assert.equal(status.available, false);
  assert.equal(status.checks?.length, 2);
  assert.match(logs.join('\n'), /Clash.*TCP: failed.*出口: 不可达/);
  assert.match(logs.join('\n'), /v2rayN.*TCP: failed.*出口: 不可达/);
});

test('manual uses the selected profile with no TCP or exit probes', async () => {
  const config = settings();
  config.proxyMode = 'manual';
  config.selectedProxyProfileId = 'v2rayn';
  let probes = 0;
  const service = new ProxyService({ getSettings: () => config, log: () => {},
    probe: async profile => { probes++; return passed(profile); },
    tcpProbe: async () => { probes++; return { ok: true }; } });
  assert.equal((await service.resolve()).url, v2rayn.url);
  assert.equal((await service.getStatus(true)).url, v2rayn.url);
  assert.equal(probes, 0);
  assert.equal((await service.getStatus()).testedAt, undefined);
});

test('direct checks only the direct exit and clearly reports a blocked exit', async () => {
  const config = settings();
  config.proxyMode = 'direct';
  let ok = true;
  const tried: string[] = [];
  const service = new ProxyService({ getSettings: () => config, log: () => {},
    probe: async profile => { tried.push(profile.id); return { ...passed(profile), exit: ok ? 'passed' : 'failed' }; } });
  assert.equal((await service.resolve()).url, '');
  assert.deepEqual(tried, ['direct']);
  ok = false;
  assert.equal((await service.getStatus(true)).available, false);
  assert.match((await service.getStatus()).message ?? '', /直连不可用/);
});

test('successful exits are cached for 60s while new requests still check the cached TCP port', async () => {
  let now = 100_000;
  let exits = 0;
  let tcp = 0;
  const service = new ProxyService({ getSettings: settings, now: () => now, log: () => {},
    probe: async profile => { exits++; return passed(profile); },
    tcpProbe: async () => { tcp++; return { ok: true }; } });
  const first = await service.resolve();
  now += 59_999;
  const second = await service.resolve();
  assert.equal(second.cached, true);
  assert.equal(second.testedAt, first.testedAt);
  assert.equal(exits, 1);
  assert.equal(tcp, 1);
  now++;
  assert.equal((await service.resolve()).cached, false);
  assert.equal(exits, 2);
});

test('closing a cached proxy triggers a fresh scan immediately', async () => {
  let clashRunning = true;
  const service = new ProxyService({ getSettings: settings, log: () => {},
    probe: async profile => profile.id === 'clash' && !clashRunning ? failed(profile) : passed(profile),
    tcpProbe: async () => ({ ok: clashRunning }) });
  assert.equal((await service.resolve()).profileId, 'clash');
  clashRunning = false;
  assert.equal((await service.resolve()).profileId, 'v2rayn');
});

test('failures are retried on the next operation rather than cached for 60s', async () => {
  let running = false;
  const service = new ProxyService({ getSettings: settings, log: () => {},
    probe: async profile => running ? passed(profile) : failed(profile) });
  await assert.rejects(service.resolve(), /代理档位均不可用/);
  running = true;
  assert.equal((await service.resolve()).available, true);
});

test('concurrent requests share one probe and receive independent status snapshots', async () => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let probes = 0;
  const service = new ProxyService({ getSettings: settings, log: () => {},
    probe: async profile => { probes++; await waiting; return passed(profile); } });
  const first = service.resolve();
  const second = service.resolve();
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(probes, 1);
  a.checks!.length = 0;
  assert.equal(b.checks?.length, 1);
  assert.equal((await service.getStatus()).checks?.length, 1);
});

test('late probes cannot overwrite the status for newly saved settings', async () => {
  const config = settings();
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const service = new ProxyService({ getSettings: () => config, log: () => {},
    probe: async profile => { await waiting; return passed(profile); } });
  const old = service.resolve();
  config.proxyMode = 'manual';
  config.selectedProxyProfileId = 'v2rayn';
  assert.equal((await service.resolve()).profileId, 'v2rayn');
  release();
  assert.equal((await old).profileId, 'clash');
  assert.equal((await service.getStatus()).profileId, 'v2rayn');
});

test('execution failure invalidates cached success and is visible until the next operation', async () => {
  let probes = 0;
  const service = new ProxyService({ getSettings: settings, log: () => {},
    probe: async profile => { probes++; return passed(profile); },
    tcpProbe: async () => ({ ok: true }) });
  await service.resolve();
  service.reportFailure(clash.url, new AppError('NETWORK_ERROR', '代理不可用：连接失败'));
  assert.equal((await service.getStatus()).available, false);
  await service.resolve();
  assert.equal(probes, 2);
  assert.equal((await service.getStatus()).available, true);
});

test('forced refresh and settings changes bypass the successful exit cache', async () => {
  const config = settings();
  let probes = 0;
  const service = new ProxyService({ getSettings: () => config, log: () => {},
    probe: async profile => { probes++; return passed(profile); }, tcpProbe: async () => ({ ok: true }) });
  await service.resolve();
  await service.getStatus(true);
  assert.equal(probes, 2);
  config.proxyProfiles.reverse();
  assert.equal((await service.resolve()).profileId, 'v2rayn');
  assert.equal(probes, 3);
});

test('a forced refresh during a cached TCP check still performs an exit check', async () => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let probes = 0;
  const service = new ProxyService({ getSettings: settings, log: () => {},
    probe: async profile => { probes++; return passed(profile); },
    tcpProbe: async () => { await waiting; return { ok: true }; } });
  await service.resolve();
  const cached = service.resolve();
  const forced = service.getStatus(true);
  release();
  assert.equal((await cached).cached, true);
  assert.equal((await forced).cached, false);
  assert.equal(probes, 2);
});

