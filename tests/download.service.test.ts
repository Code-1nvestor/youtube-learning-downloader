import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { calculateRequiredDiskBytes, DownloadService } from '../server/services/download.service.ts';
import { AppError } from '../server/types/errors.ts';
import type { DownloadTask } from '../server/types/download.ts';

const TEST_TEMP_ROOT = path.join(os.tmpdir(), 'yld-download-service-tests');

function createTask(overrides: Partial<DownloadTask> = {}): DownloadTask {
  return {
    id: 'task-1',
    videoId: 'BaW_jenozKc',
    title: 'yt-dlp test video',
    formatId: 'bestvideo+bestaudio/best',
    container: 'mp4',
    outputPath: 'C:\\Downloads\\test.mp4',
    subtitleLangs: [],
    subtitleMode: 'none',
    autoSubtitle: false,
    status: 'queued',
    progress: 0,
    speed: '',
    eta: '',
    downloadedBytes: 0,
    totalBytes: 0,
    estimatedBytes: 0,
    retryCount: 0,
    maxRetries: 2,
    createdAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  };
}

test('builds download arguments with ffmpeg, subtitles, cookies, and a safe video URL', () => {
  const service = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: TEST_TEMP_ROOT,
    ffmpegBinary: 'C:\\Tools\\ffmpeg.exe',
    denoBinary: 'C:\\Tools\\deno.exe',
    getCookieArg: () => ({ flag: '--cookies', value: 'C:\\Data\\cookies.txt' }),
    getProxyUrl: () => 'http://127.0.0.1:7890',
  });

  const args = service.buildDownloadArgs(createTask({
    subtitleLangs: ['zh-Hans', 'en'],
    subtitleMode: 'separate',
    autoSubtitle: true,
  }), 'auto', 'http://127.0.0.1:7890');

  assert.deepEqual(args.slice(0, 8), [
    '-f',
    'bestvideo+bestaudio/best',
    '--paths',
    'home:C:\\Downloads',
    '--paths',
    `temp:${path.join(TEST_TEMP_ROOT, 'task-1')}`,
    '-o',
    'test.mp4',
  ]);
  assert.ok(args.includes('--ffmpeg-location'));
  assert.ok(args.includes('--merge-output-format'));
  assert.ok(args.includes('--write-subs'));
  assert.ok(args.includes('--write-auto-subs'));
  assert.ok(args.includes('--convert-subs'));
  assert.deepEqual(args.slice(args.indexOf('--js-runtimes'), args.indexOf('--js-runtimes') + 2), [
    '--js-runtimes',
    'deno:C:\\Tools\\deno.exe',
  ]);
  assert.deepEqual(args.slice(-5), [
    '--proxy',
    'http://127.0.0.1:7890',
    '--cookies',
    'C:\\Data\\cookies.txt',
    'https://www.youtube.com/watch?v=BaW_jenozKc',
  ]);
});

test('adds gentle download limits only while gentle mode is enabled', () => {
  const gentleSettings = {
    gentleMode: true,
    gentleRateLimitMbps: 3,
    gentleCooldownSeconds: 30,
    gentleBatchLimit: 20,
  };
  const gentle = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: TEST_TEMP_ROOT,
    getGentleSettings: () => gentleSettings,
  });
  const gentleArgs = gentle.buildDownloadArgs(createTask());
  assert.deepEqual(gentleArgs.slice(gentleArgs.indexOf('--limit-rate'), gentleArgs.indexOf('--limit-rate') + 6), [
    '--limit-rate',
    '3M',
    '--concurrent-fragments',
    '1',
    '--sleep-requests',
    '1',
  ]);
  assert.equal(gentleArgs.includes('--limit-rate'), true);
  assert.equal(gentleArgs.includes('--concurrent-fragments'), true);
  assert.equal(gentleArgs.includes('--sleep-requests'), true);

  const normal = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: TEST_TEMP_ROOT,
    getGentleSettings: () => ({ ...gentleSettings, gentleMode: false }),
  });
  const normalArgs = normal.buildDownloadArgs(createTask());
  assert.equal(normalArgs.includes('--limit-rate'), false);
  assert.equal(normalArgs.includes('--concurrent-fragments'), false);
  assert.equal(normalArgs.includes('--sleep-requests'), false);
});

test('blocks a download before launch when disk space is insufficient', () => {
  const estimatedBytes = 400 * 1024 * 1024;
  const service = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: TEST_TEMP_ROOT,
    getAvailableDiskBytes: () => 100 * 1024 * 1024,
  });

  assert.throws(
    () => service.checkDiskSpace(createTask({ estimatedBytes })),
    (error: unknown) => error instanceof AppError && error.code === 'DISK_FULL',
  );
  assert.equal(calculateRequiredDiskBytes(0), 256 * 1024 * 1024);
});

test('allows a download when disk space is sufficient or cannot be read', () => {
  const sufficient = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: TEST_TEMP_ROOT,
    getAvailableDiskBytes: () => 2 * 1024 * 1024 * 1024,
  });
  const unknown = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: TEST_TEMP_ROOT,
    getAvailableDiskBytes: () => null,
  });

  assert.doesNotThrow(() => sufficient.checkDiskSpace(createTask({ estimatedBytes: 400 * 1024 * 1024 })));
  assert.doesNotThrow(() => unknown.checkDiskSpace(createTask()));
});

test('extracts real MP3 and M4A audio instead of only changing the file extension', () => {
  const service = new DownloadService({ binary: 'yt-dlp', tempRootPath: TEST_TEMP_ROOT });

  for (const container of ['mp3', 'm4a']) {
    const args = service.buildDownloadArgs(createTask({
      container,
      outputPath: `C:\\Downloads\\audio.${container}`,
      formatId: 'bestaudio/best',
    }));
    const extractIndex = args.indexOf('--extract-audio');
    assert.ok(extractIndex >= 0);
    assert.deepEqual(args.slice(extractIndex, extractIndex + 3), [
      '--extract-audio',
      '--audio-format',
      container,
    ]);
    assert.equal(args.includes('--merge-output-format'), false);
  }
});

test('re-encodes non-WebM source formats into a real WebM output', () => {
  const service = new DownloadService({ binary: 'yt-dlp', tempRootPath: TEST_TEMP_ROOT });
  const args = service.buildDownloadArgs(createTask({
    container: 'webm',
    outputPath: 'C:\\Downloads\\video.webm',
    formatId: '95',
  }));

  assert.deepEqual(
    args.slice(args.indexOf('--merge-output-format'), args.indexOf('--merge-output-format') + 4),
    ['--merge-output-format', 'webm/mkv', '--recode-video', 'webm'],
  );
});

test('keeps anonymous format identity during download and only retries Cookie after bot verification', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-auth-download-'));
  const calls: string[][] = [];
  const service = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: path.join(root, 'cache'),
    getAvailableDiskBytes: () => null,
    getCookieArg: () => ({ flag: '--cookies', value: 'C:\\Data\\youtube-auth.txt' }),
    runProcessStreaming: async (_command, args) => {
      calls.push(args);
      return calls.length === 1
        ? { stdout: '', stderr: 'Sign in to confirm you are not a bot', exitCode: 1, durationMs: 1 }
        : { stdout: '', stderr: '', exitCode: 0, durationMs: 1 };
    },
  });
  const task = createTask({
    id: 'anonymous-4k',
    formatId: '401+bestaudio[ext=webm]/401+bestaudio',
    authentication: 'anonymous',
    outputPath: path.join(root, 'downloads', 'test.webm'),
    container: 'webm',
  });

  try {
    await service.download(task, new AbortController().signal, { onProgress: () => {} });
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.includes('--cookies'), false);
    assert.equal(calls[1]?.includes('--cookies'), true);
    assert.equal(calls[0]?.[calls[0]!.indexOf('-f') + 1], task.formatId);
    assert.equal(calls[1]?.[calls[1]!.indexOf('-f') + 1], task.formatId);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects embedded subtitles for audio-only output before launching yt-dlp', () => {
  const service = new DownloadService({ binary: 'yt-dlp', tempRootPath: TEST_TEMP_ROOT });

  for (const subtitleLangs of [['en'], []]) {
    assert.throws(
      () => service.buildDownloadArgs(createTask({
        container: 'mp3',
        outputPath: 'C:\\Downloads\\audio.mp3',
        formatId: 'bestaudio/best',
        subtitleLangs,
        subtitleMode: 'embed',
      })),
      (error: unknown) => error instanceof AppError && error.code === 'INVALID_PARAM',
    );
  }
});

test('parses JSON progress output and ignores unrelated or malformed lines', () => {
  const service = new DownloadService({ binary: 'yt-dlp', tempRootPath: TEST_TEMP_ROOT });
  const parsed = service.parseProgress(
    '[download] {"percent":" 42.3%","speed":" 2.34MiB/s","eta":" 00:41","downloaded_bytes":52000000,"total_bytes":123456789}',
  );

  assert.deepEqual(parsed, {
    stage: 'downloading-video',
    percent: 42.3,
    downloadedBytes: 52000000,
    totalBytes: 123456789,
    speed: '2.34MiB/s',
    eta: '00:41',
  });
  assert.equal(service.parseProgress('[download] 42.3%')?.percent, undefined);
  assert.equal(service.parseProgress('{not-json}'), null);
});

test('isolates and removes only one cancelled task artifacts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-artifacts-'));
  const tempRootPath = path.join(root, 'download-cache');
  const outputPath = path.join(root, 'downloads', 'lesson.mp4');
  const service = new DownloadService({ binary: 'yt-dlp', tempRootPath });
  const task = createTask({ id: 'safe-task-1', outputPath });
  const siblingTask = createTask({ id: 'safe-task-2', outputPath: path.join(root, 'downloads', 'other.mp4') });

  try {
    fs.mkdirSync(service.getTaskTempPath(task), { recursive: true });
    fs.mkdirSync(service.getTaskTempPath(siblingTask), { recursive: true });
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(path.join(service.getTaskTempPath(task), 'video.part'), 'partial');
    fs.writeFileSync(path.join(service.getTaskTempPath(siblingTask), 'keep.part'), 'keep');
    fs.writeFileSync(outputPath, 'cancelled output');

    service.discardTaskArtifacts(task);

    assert.equal(fs.existsSync(service.getTaskTempPath(task)), false);
    assert.equal(fs.existsSync(outputPath), false);
    assert.equal(fs.existsSync(path.join(service.getTaskTempPath(siblingTask), 'keep.part')), true);
    assert.throws(
      () => service.getTaskTempPath(createTask({ id: '../outside' })),
      (error: unknown) => error instanceof AppError && error.code === 'PATH_NOT_ALLOWED',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('refreshes async proxy before each download attempt and can switch to explicit direct access', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-proxy-download-'));
  const calls: string[][] = [];
  let proxyUrl = 'http://127.0.0.1:10808';
  let proxyReads = 0;
  let observedEnv: NodeJS.ProcessEnv | undefined;
  const service = new DownloadService({
    binary: 'yt-dlp',
    tempRootPath: path.join(root, 'cache'),
    getAvailableDiskBytes: () => null,
    getProxyUrl: async () => { proxyReads++; return proxyUrl; },
    getCookieArg: () => ({ flag: '--cookies', value: 'test-cookie.txt' }),
    runProcessStreaming: async (_command, args, options) => {
      calls.push(args);
      observedEnv = options?.env;
      if (calls.length === 1) {
        proxyUrl = 'http://127.0.0.1:7890';
        return { stdout: '', stderr: 'Sign in to confirm you are not a bot', exitCode: 1, durationMs: 1 };
      }
      return { stdout: '', stderr: '', exitCode: 0, durationMs: 1 };
    },
  });
  const task = createTask({ authentication: 'anonymous', outputPath: path.join(root, 'downloads', 'test.mp4') });
  try {
    await service.download(task, new AbortController().signal, { onProgress: () => {} });
    assert.equal(proxyReads, 2);
    assert.equal(calls[0]?.[calls[0].indexOf('--proxy') + 1], 'http://127.0.0.1:10808');
    assert.equal(calls[1]?.[calls[1].indexOf('--proxy') + 1], 'http://127.0.0.1:7890');
    proxyUrl = '';
    await service.download(task, new AbortController().signal, { onProgress: () => {} });
    assert.equal(proxyReads, 3);
    assert.equal(calls[2]?.includes('--proxy'), false);
    assert.equal(calls[2]?.includes('--ignore-config'), true);
    assert.equal(observedEnv?.no_proxy, '*');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('aborting while the proxy is being read prevents starting the download process', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-proxy-abort-'));
  let releaseProxy!: (proxyUrl: string) => void;
  let proxyReadStarted!: () => void;
  const started = new Promise<void>((resolve) => { proxyReadStarted = resolve; });
  let launches = 0;
  const service = new DownloadService({
    binary: 'fake-yt-dlp', tempRootPath: path.join(root, 'cache'),
    getAvailableDiskBytes: () => null,
    getProxyUrl: () => {
      proxyReadStarted();
      return new Promise<string>((resolve) => { releaseProxy = resolve; });
    },
    runProcessStreaming: async () => {
      launches++;
      return { stdout: '', stderr: '', exitCode: 0, durationMs: 1 };
    },
  });
  const controller = new AbortController();
  try {
    const execution = service.download(
      createTask({ authentication: 'anonymous', outputPath: path.join(root, 'downloads', 'test.mp4') }),
      controller.signal, { onProgress: () => {} },
    );
    await started;
    controller.abort();
    releaseProxy('http://127.0.0.1:10808');
    await assert.rejects(execution, (error: unknown) => error instanceof Error && error.name === 'AbortError');
    assert.equal(launches, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('download reports a proxy connection failure without misclassifying it as authentication', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-proxy-failure-'));
  let failures = 0;
  const service = new DownloadService({
    binary: 'fake-yt-dlp', tempRootPath: path.join(root, 'cache'), getAvailableDiskBytes: () => null,
    getProxyUrl: () => 'http://127.0.0.1:10808',
    onProxyFailure: () => { failures++; },
    runProcessStreaming: async () => ({ stdout: '', stderr: 'ERROR: Connection refused', exitCode: 1, durationMs: 1 }),
  });
  try {
    await assert.rejects(service.download(
      createTask({ outputPath: path.join(root, 'downloads', 'test.mp4') }),
      new AbortController().signal, { onProgress: () => {} },
    ), (error: unknown) => error instanceof AppError && error.code === 'NETWORK_ERROR' && /代理不可用/.test(error.message));
    assert.equal(failures, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
