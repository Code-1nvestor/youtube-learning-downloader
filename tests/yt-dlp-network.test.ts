import assert from 'node:assert/strict';
import test from 'node:test';
import { getYtDlpNetworkArgs, getYtDlpProcessEnv, injectYtDlpNetworkArgs } from '../server/core/yt-dlp-network.ts';

test('builds proxy and Cookie arguments as separate process arguments', () => {
  assert.deepEqual(
    getYtDlpNetworkArgs(
      () => ' http://127.0.0.1:7890 ',
      () => ({ flag: '--cookies-from-browser', value: 'edge' }),
    ),
    ['--proxy', 'http://127.0.0.1:7890', '--cookies-from-browser', 'edge'],
  );
});

test('injects network arguments immediately before the target URL', () => {
  assert.deepEqual(
    injectYtDlpNetworkArgs(
      ['--dump-json', '--no-playlist', 'https://example.test/video'],
      () => 'socks5h://127.0.0.1:1080',
    ),
    ['--dump-json', '--no-playlist', '--proxy', 'socks5h://127.0.0.1:1080', 'https://example.test/video'],
  );
  assert.deepEqual(injectYtDlpNetworkArgs(['https://example.test/video']), ['https://example.test/video']);
});

test('explicit direct access omits proxy arguments while undefined remains compatible', () => {
  assert.deepEqual(getYtDlpNetworkArgs(''), ['--ignore-config']);
  assert.deepEqual(getYtDlpNetworkArgs(() => '   '), ['--ignore-config']);
  assert.deepEqual(getYtDlpNetworkArgs(undefined), []);
  assert.deepEqual(
    injectYtDlpNetworkArgs(['--dump-json', 'https://example.test/video'], ''),
    ['--dump-json', '--ignore-config', 'https://example.test/video'],
  );
});

test('proxy snapshots isolate inherited environment and direct access blocks Windows proxy fallback', () => {
  const inherited = {
    HTTP_PROXY: 'http://old:1', https_proxy: 'http://old:2', All_Proxy: 'socks5://old:3',
    NO_PROXY: 'youtube.com', ftp_proxy: 'http://old:4', Path: 'keep-path', ELECTRON_RUN_AS_NODE: '1',
  };
  assert.equal(getYtDlpProcessEnv(undefined, inherited), undefined);
  assert.deepEqual(getYtDlpProcessEnv('', inherited), {
    Path: 'keep-path', ELECTRON_RUN_AS_NODE: '1', no_proxy: '*',
  });
  assert.deepEqual(getYtDlpProcessEnv('http://127.0.0.1:7890', inherited), {
    Path: 'keep-path', ELECTRON_RUN_AS_NODE: '1',
  });
  assert.equal(inherited.NO_PROXY, 'youtube.com');
});

test('direct snapshots ignore external yt-dlp proxy configuration while retaining explicit app Cookie arguments', () => {
  const cookie = () => ({ flag: '--cookies' as const, value: 'app-cookie.txt' });
  assert.deepEqual(getYtDlpNetworkArgs('', cookie), ['--ignore-config', '--cookies', 'app-cookie.txt']);
  assert.deepEqual(getYtDlpNetworkArgs(undefined, cookie), ['--cookies', 'app-cookie.txt']);
});
