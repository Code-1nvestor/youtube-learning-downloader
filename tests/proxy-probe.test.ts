import assert from 'node:assert/strict';
import test from 'node:test';
import { probeProxyProfile } from '../server/core/proxy-probe.ts';

test('exit probes use the same default proxy port as the TCP and URL layers', async () => {
  for (const [url, expected] of [
    ['http://localhost', 'http://localhost:80'],
    ['https://localhost', 'https://localhost:443'],
    ['socks5://localhost', 'socks5://localhost:1080'],
    ['socks5h://localhost', 'socks5h://localhost:1080'],
    ['http://[::1]:7890', 'http://[::1]:7890'],
  ]) {
    const result = await probeProxyProfile({ id: 'test', name: 'test', url: url! }, {
      tcpProbe: async () => ({ ok: true }),
      runProcess: async (_binary, args) => {
        assert.equal(args[args.indexOf('--proxy') + 1], expected);
        assert.equal(args[0], '--disable');
        assert.ok(args.includes('--head'));
        assert.equal(args[args.indexOf('--noproxy') + 1], '');
        assert.ok(!args.includes('--insecure'));
        return { stdout: '204', stderr: '', exitCode: 0, durationMs: 1 };
      },
    });
    assert.equal(result.exit, 'passed');
  }
});

test('a failed TCP check never sends an exit request and explains the skipped stage', async () => {
  let launches = 0;
  const result = await probeProxyProfile({ id: 'test', name: 'test', url: 'http://localhost:7890' }, {
    tcpProbe: async () => ({ ok: false, reason: '端口无监听' }),
    runProcess: async () => { launches++; throw new Error('must not run'); },
  });
  assert.equal(launches, 0);
  assert.equal(result.tcp, 'failed');
  assert.equal(result.exit, 'skipped');
  assert.match(result.reason ?? '', /出口不可达.*未发送出口请求/);
});

test('exit probes reject interception pages and certificate failures without leaking raw output', async () => {
  for (const response of [{ stdout: '200', exitCode: 0 }, { stdout: '000', exitCode: 60 }]) {
    const result = await probeProxyProfile({ id: 'test', name: 'test', url: 'http://localhost:7890' }, {
      tcpProbe: async () => ({ ok: true }),
      runProcess: async () => ({ ...response, stderr: 'private raw output', durationMs: 1 }),
    });
    assert.equal(result.exit, 'failed');
    assert.match(result.reason ?? '', /HTTP 200|证书校验失败/);
    assert.doesNotMatch(result.reason ?? '', /private/);
  }
});
