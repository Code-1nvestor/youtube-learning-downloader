import assert from 'node:assert/strict';
import test from 'node:test';
import { runProcess, runProcessStreaming } from '../server/core/process.ts';
import { getYtDlpProcessEnv } from '../server/core/yt-dlp-network.ts';

test('both process executors pass the isolated direct environment to their child process', async () => {
  const env = getYtDlpProcessEnv('', {
    ...process.env, HTTP_PROXY: 'http://obsolete:10808', HTTPS_PROXY: 'http://obsolete:10808',
    ALL_PROXY: 'socks5://obsolete:10808', NO_PROXY: 'example.test', YLD_ENV_TEST_MARKER: 'kept',
  });
  const script = 'console.log(JSON.stringify({no_proxy:process.env.no_proxy,marker:process.env.YLD_ENV_TEST_MARKER,proxyKeys:Object.keys(process.env).filter(k=>/_proxy$/i.test(k))}))';
  for (const execute of [runProcess, runProcessStreaming]) {
    const result = await execute(process.execPath, ['-e', script], { env, timeoutMs: 10_000 });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(JSON.parse(result.stdout), { no_proxy: '*', marker: 'kept', proxyKeys: ['no_proxy'] });
  }
});
