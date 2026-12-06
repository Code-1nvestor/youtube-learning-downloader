import assert from 'node:assert/strict';
import test from 'node:test';
import { contextualizeYtDlpProxyError, sanitizeYtDlpDiagnostic, translateDownloadError, translateYtDlpError } from '../server/core/yt-dlp-errors.ts';
import { AppError } from '../server/types/errors.ts';

test('translates common yt-dlp resolve failures into stable application error codes', () => {
  assert.equal(translateYtDlpError('ERROR: Video unavailable', '解析失败').code, 'VIDEO_UNAVAILABLE');
  assert.equal(translateYtDlpError('HTTP Error 429: Too Many Requests', '解析失败').code, 'RATE_LIMITED');
  assert.equal(translateYtDlpError('No space left on device', '解析失败').code, 'DISK_FULL');
  assert.equal(translateYtDlpError('Temporary failure in name resolution', '解析失败').code, 'NETWORK_ERROR');
});

test('uses the download-specific fallback while retaining recognized failures', () => {
  assert.equal(translateDownloadError('ERROR: private video', '课程').code, 'VIDEO_UNAVAILABLE');
  assert.equal(translateDownloadError('Temporary failure in name resolution', '课程').code, 'NETWORK_ERROR');
  assert.equal(translateDownloadError('unexpected extractor failure', '课程').code, 'DOWNLOAD_FAILED');
});

test('classifies only explicit yt-dlp Cookie failures as COOKIE_ERROR', () => {
  const cookieFailures = [
    'ERROR: Could not copy Chrome cookie database. See issue 7271',
    'ERROR: Failed to decrypt with DPAPI. See issue 10927',
    'ERROR: could not find firefox cookies database in C:/Profiles',
    "ERROR: 'cookies.txt' does not look like a Netscape format cookies file",
  ];

  for (const stderr of cookieFailures) {
    const resolved = translateYtDlpError(stderr, '解析失败');
    assert.equal(resolved.code, 'COOKIE_ERROR');
    assert.equal(resolved.statusCode, 400);
    assert.equal(translateDownloadError(stderr, '课程').code, 'COOKIE_ERROR');
  }

  assert.equal(
    translateYtDlpError('Permission denied while writing output.mp4', '解析失败').code,
    'UNKNOWN',
  );
  assert.equal(
    translateYtDlpError('failed to decrypt media manifest', '解析失败').code,
    'UNKNOWN',
  );
  assert.equal(
    translateYtDlpError('unable to download webpage', '解析失败').code,
    'NETWORK_ERROR',
  );
});

test('proxy context identifies transport refusal and timeout but preserves content and authentication failures', () => {
  const reported: string[] = [];
  for (const stderr of ['Connection refused', 'ProxyError: Failed to connect', 'getaddrinfo failed', 'Connection timed out']) {
    const failure = contextualizeYtDlpProxyError(translateYtDlpError(stderr, '解析失败'), 'http://127.0.0.1:10808',
      (url) => { reported.push(url); });
    assert.ok(failure instanceof AppError);
    assert.equal(failure.code, 'NETWORK_ERROR');
    assert.match(failure.message, /代理不可用.*检查代理软件是否启动或切换档位/);
  }
  assert.equal(reported.length, 4);
  for (const stderr of ['Sign in to confirm you are not a bot', 'Video unavailable', 'Failed to decrypt with DPAPI', 'Unable to download webpage: HTTP Error 403: Forbidden']) {
    const original = translateYtDlpError(stderr, '解析失败');
    assert.equal(contextualizeYtDlpProxyError(original, 'http://127.0.0.1:10808', () => {
      assert.fail('not a proxy transport failure');
    }), original);
  }
  const timeout = new AppError('TIMEOUT', 'command timed out');
  assert.match((contextualizeYtDlpProxyError(timeout, 'http://127.0.0.1:10808') as AppError).message, /代理不可用/);
});

test('direct transport failures keep their original message and still invalidate the selected snapshot', () => {
  const original = translateYtDlpError('Connection refused', '解析失败');
  let reportedUrl: string | undefined;
  assert.equal(contextualizeYtDlpProxyError(original, '', (url) => { reportedUrl = url; }), original);
  assert.equal(reportedUrl, '');
  assert.equal(contextualizeYtDlpProxyError(original), original);
});

test('metadata lookup reports missing playable formats before the user chooses a quality', () => {
  const error = translateYtDlpError('ERROR: Requested format is not available', '解析视频失败', 'resolve');
  assert.equal(error.code, 'NO_PLAYABLE_FORMATS');
  assert.match(error.message, /未取得可用的音频或视频格式/);
});

test('format selection failures retain a stable code and actionable message', () => {
  for (const stderr of [
    'ERROR: [youtube] testvideo01: Requested format is not available. Use --list-formats for a list of available formats',
    'ERROR: Requested formats are not available',
  ]) {
    const error = translateDownloadError(stderr, '课程');
    assert.equal(error.code, 'FORMAT_UNAVAILABLE');
    assert.equal(error.statusCode, 409);
    assert.match(error.message, /重新解析.*不会自动降低画质/);
    assert.equal(translateYtDlpError(stderr, '解析失败').code, 'FORMAT_UNAVAILABLE');
  }
});

test('explicit expired or rotated Cookies are distinguished from network and speculative warnings', () => {
  for (const stderr of [
    'WARNING: The provided YouTube account cookies are no longer valid. They have likely been rotated by the browser.',
    'ERROR: Cookie expired',
    'ERROR: Cookies have expired',
    'ERROR: Cookies have been rotated',
  ]) {
    const error = translateDownloadError(stderr, '课程');
    assert.equal(error.code, 'COOKIE_ERROR');
    assert.match(error.message, /重新登录并更新 Cookie/);
  }
  assert.equal(translateDownloadError('Cookies may have expired', '课程').code, 'DOWNLOAD_FAILED');
  assert.equal(translateDownloadError('Cookies have not expired; connection refused', '课程').code, 'NETWORK_ERROR');
});

test('HTTP 403 preserves the refusal cause without invalidating the proxy', () => {
  const error = translateDownloadError('ERROR: unable to download video data: HTTP Error 403: Forbidden', '课程');
  assert.equal(error.code, 'DOWNLOAD_FAILED');
  assert.match(error.message, /HTTP 403/);
  assert.equal(contextualizeYtDlpProxyError(error, 'http://127.0.0.1:10808', () => {
    assert.fail('403 is not a proxy transport failure');
  }), error);
});

test('diagnostic sanitizer hides whole credential lines and all URLs', () => {
  for (const line of [
    'Cookie: SID=secret-cookie; other=another-secret',
    'Authorization: Bearer secret-bearer',
    'po_token=bare-secret',
    'visitorData: secret-visitor',
    'token: secret-token',
    'SAPISID=secret-sid',
    'password=secret-password',
  ]) {
    assert.equal(sanitizeYtDlpDiagnostic(line), '[已隐藏敏感诊断信息]');
  }
  const safe = sanitizeYtDlpDiagnostic('ERROR: ffmpeg rejected https://media.example/video?sig=secret through socks5://user:pass@127.0.0.1:10808');
  assert.equal(safe, 'ERROR: ffmpeg rejected [URL 已隐藏] through [URL 已隐藏]');
  assert.doesNotMatch(safe, /secret|user:pass|media\.example/);
});

test('diagnostic sanitizer removes terminal controls and bounds diagnostic size', () => {
  assert.equal(sanitizeYtDlpDiagnostic('\u001b[31mERROR:\u001b[0m bad\u0000data\u202e'), 'ERROR: bad data');
  assert.equal(sanitizeYtDlpDiagnostic(`ERROR: ${'A'.repeat(80)}`), 'ERROR: [长标识已隐藏]');
  assert.ok(sanitizeYtDlpDiagnostic('error '.repeat(1000)).length <= 400);
});

test('unknown download failures retain the final fatal summary without signed URLs or trailing noise', () => {
  const error = translateDownloadError([
    'ERROR: older failure',
    'ERROR: Postprocessing: invalid container at https://media.example/clip?sig=hidden-secret',
    '[debug] process exited',
  ].join('\n'), '课程');
  assert.equal(error.code, 'DOWNLOAD_FAILED');
  assert.match(error.message, /下载失败: 课程.*Postprocessing: invalid container/);
  assert.doesNotMatch(error.message, /hidden-secret|media\.example|older failure|process exited/);
  assert.ok(error.message.length <= 400);
  assert.match(translateDownloadError('ERROR: token=secret', '课程').message, /已隐藏敏感诊断信息/);
  assert.doesNotMatch(translateDownloadError('ERROR: token=secret', '课程').message, /token=secret/);
  assert.match(translateDownloadError('', '课程').message, /未提供具体错误/);
});
