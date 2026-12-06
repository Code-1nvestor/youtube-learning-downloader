import assert from 'node:assert/strict';
import test from 'node:test';
import { YtDlpService } from '../server/core/yt-dlp.service.ts';
import type { ProcessResult } from '../server/core/process.ts';
import { AppError } from '../server/types/errors.ts';
import { buildPresetFormatSelector, buildResolutionChoices } from '../client/src/utils/formats.ts';

const VIDEO_URL = 'https://www.youtube.com/watch?v=BaW_jenozKc';

function result(stdout: string, stderr = '', exitCode = 0): ProcessResult {
  return { stdout, stderr, exitCode, durationMs: 1 };
}

function videoJson(formatId: string, height: number): string {
  return JSON.stringify({
    id: 'BaW_jenozKc',
    title: 'test',
    formats: [{
      format_id: formatId,
      ext: 'webm',
      width: 3840,
      height,
      vcodec: 'vp9',
      acodec: 'none',
    }],
  });
}

test('resolves public video anonymously and never injects configured Cookie', async () => {
  const calls: string[][] = [];
  const service = new YtDlpService({
    getCookieArg: () => ({ flag: '--cookies', value: 'C:\\Data\\youtube-auth.txt' }),
    runProcess: async (_command, args) => {
      calls.push(args);
      return result(videoJson('401', 2160));
    },
  });

  const resolved = await service.resolve(VIDEO_URL);

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.includes('--cookies'), false);
  assert.equal(resolved.videos[0]?.authentication, 'anonymous');
  assert.equal(resolved.videos[0]?.accessMode, 'direct');
  assert.equal(resolved.videos[0]?.formats[0]?.formatId, '401');
  assert.equal(resolved.videos[0]?.formats[0]?.resolution, '3840x2160');
});

test('uses anonymous mweb PO Token profile and reports the locked access mode', async () => {
  const calls: string[][] = [];
  const service = new YtDlpService({
    denoBinary: 'C:\\Tools\\deno.exe',
    getYoutubeRuntimeConfig: () => ({
      denoBinary: 'C:\\Tools\\deno.exe',
      poTokenProvider: {
        pluginPath: 'C:\\Components\\provider',
        baseUrl: 'http://127.0.0.1:4416',
        version: '1.3.2',
      },
    }),
    getCookieArg: () => ({ flag: '--cookies', value: 'C:\\Data\\youtube-auth.txt' }),
    runProcess: async (_command, args) => {
      calls.push(args);
      return result(videoJson('401', 2160));
    },
  });

  const resolved = await service.resolve(VIDEO_URL);
  const args = calls[0] ?? [];
  assert.equal(args.includes('--cookies'), false);
  assert.deepEqual(args.slice(args.indexOf('--plugin-dirs'), args.indexOf('--plugin-dirs') + 2), [
    '--plugin-dirs',
    'C:\\Components\\provider',
  ]);
  assert.ok(args.includes('youtube:player_client=mweb'));
  assert.ok(args.includes('youtubepot-bgutilhttp:base_url=http://127.0.0.1:4416'));
  assert.equal(resolved.videos[0]?.accessMode, 'pot');
});

test('uses Cookie only after anonymous bot verification fails', async () => {
  const calls: string[][] = [];
  const service = new YtDlpService({
    getCookieArg: () => ({ flag: '--cookies', value: 'C:\\Data\\youtube-auth.txt' }),
    runProcess: async (_command, args) => {
      calls.push(args);
      if (calls.length === 1) {
        return result('', 'WARNING: HTTP Error 429: Too Many Requests\nERROR: Sign in to confirm you are not a bot', 1);
      }
      return result(videoJson('96', 1080));
    },
  });

  const resolved = await service.resolve(VIDEO_URL);

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.includes('--cookies'), false);
  assert.deepEqual(calls[1]?.slice(-3), [
    '--cookies',
    'C:\\Data\\youtube-auth.txt',
    VIDEO_URL,
  ]);
  assert.equal(resolved.videos[0]?.authentication, 'cookie');
  assert.equal(resolved.videos[0]?.anonymousLoginRequired, true);
  assert.equal(resolved.videos[0]?.formats[0]?.formatId, '96');
});

test('rate limit without a login challenge reports neutral Cookie use', async () => {
  const service = new YtDlpService({
    getCookieArg: () => ({ flag: '--cookies', value: 'fixture.txt' }),
    runProcess: async (_command, args) => args.includes('--cookies')
      ? result(videoJson('96', 1080))
      : result('', 'HTTP Error 429: Too Many Requests', 1),
  });
  const video = (await service.resolve(VIDEO_URL)).videos[0]!;
  assert.equal(video.authentication, 'cookie');
  assert.equal(video.anonymousLoginRequired, undefined);
});

test('allows the Cookie connectivity check to explicitly verify configured credentials', async () => {
  const calls: string[][] = [];
  const service = new YtDlpService({
    getCookieArg: () => ({ flag: '--cookies', value: 'C:\\Data\\youtube-auth.txt' }),
    runProcess: async (_command, args) => {
      calls.push(args);
      return result(videoJson('96', 1080));
    },
  });

  const resolved = await service.resolve(VIDEO_URL, 'cookie');

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.includes('--cookies'), true);
  assert.equal(resolved.videos[0]?.authentication, 'cookie');
});

const lowQualityMwebJson = JSON.stringify({
  id: 'BaW_jenozKc',
  formats: [
    { format_id: '18', ext: 'mp4', width: 640, height: 360, vcodec: 'avc1', acodec: 'mp4a' },
    { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a' },
    { format_id: 'sb0', ext: 'mhtml', format_note: 'storyboard', vcodec: 'none', acodec: 'none' },
  ],
});
const fallbackTestOptions = {
  getCookieArg: () => ({ flag: '--cookies' as const, value: 'fixture-cookie.txt' }),
  getYoutubeRuntimeConfig: () => ({
    poTokenProvider: { pluginPath: 'provider', baseUrl: 'http://127.0.0.1:4416', version: '1.3.2' },
  }),
};

test('recovers 4K from the logged-in legacy format using the same Cookie and proxy', async () => {
  const calls: string[][] = [];
  const initialProxy = 'http://127.0.0.1:10808';
  let proxyUrl = initialProxy;
  let proxyReads = 0;
  const service = new YtDlpService({
    ...fallbackTestOptions,
    getProxyUrl: async () => { proxyReads++; return proxyUrl; },
    runProcess: async (_command, args) => {
      calls.push(args);
      if (calls.length === 1) {
        proxyUrl = 'http://127.0.0.1:7890';
        return result('', 'Sign in to confirm you are not a bot', 1);
      }
      return result(calls.length === 2 ? lowQualityMwebJson : videoJson('401', 2160));
    },
  });

  const video = (await service.resolve(VIDEO_URL)).videos[0]!;

  assert.equal(calls.length, 3);
  assert.equal(proxyReads, 1);
  for (const args of calls) {
    assert.equal(args[args.indexOf('--proxy') + 1], initialProxy);
    assert.equal(args.at(-1), VIDEO_URL);
  }
  assert.equal(calls[0]?.includes('--cookies'), false);
  const originalArgs = calls[1] ?? [];
  const fallbackArgs = calls[2] ?? [];
  for (const args of [originalArgs, fallbackArgs]) {
    assert.deepEqual(args.slice(args.indexOf('--cookies'), args.indexOf('--cookies') + 2), [
      '--cookies', 'fixture-cookie.txt',
    ]);
  }
  assert.ok(originalArgs.includes('youtube:player_client=mweb'));
  assert.equal(fallbackArgs.includes('youtube:player_client=mweb'), false);
  assert.equal(fallbackArgs.includes('--plugin-dirs'), false);
  assert.equal(video.authentication, 'cookie');
  assert.equal(video.accessMode, 'direct');
  assert.deepEqual(video.formats.map((format) => format.formatId), ['401']);
  assert.equal(buildResolutionChoices(video.formats, 'mp4')[0]?.height, 2160);
});

for (const [scenario, fallback] of [
  ['fails', result('', 'ERROR: This video is unavailable', 1)],
  ['proxy fails', result('', 'Unable to connect: connection refused', 1)],
  ['also returns 360p', result(videoJson('134', 360))],
] as const) {
  test(`keeps the original logged-in formats when the default client ${scenario}`, async () => {
    let launches = 0;
    const service = new YtDlpService({
      ...fallbackTestOptions,
      getProxyUrl: async () => 'http://127.0.0.1:10808',
      runProcess: async () => ++launches === 1 ? result(lowQualityMwebJson) : fallback,
    });

    const video = (await service.resolve(VIDEO_URL, 'cookie')).videos[0]!;

    assert.equal(video.qualityProbeFailure, scenario === 'proxy fails' ? 'proxy' : scenario === 'fails' ? 'other' : undefined);
    assert.equal(video.anonymousLoginRequired, undefined);
    assert.equal(launches, 2);
    assert.equal(video.authentication, 'cookie');
    assert.equal(video.accessMode, 'pot');
    assert.deepEqual(video.formats.map((format) => format.formatId), ['18', '140']);
  });
}

test('does not retry an anonymous legacy 360p result or attach Cookie', async () => {
  const calls: string[][] = [];
  const service = new YtDlpService({
    ...fallbackTestOptions,
    runProcess: async (_command, args) => {
      calls.push(args);
      return result(lowQualityMwebJson);
    },
  });

  const video = (await service.resolve(VIDEO_URL)).videos[0]!;

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.includes('--cookies'), false);
  assert.equal(video.authentication, 'anonymous');
  assert.equal(video.accessMode, 'pot');
  assert.equal(video.formats[0]?.formatId, '18');
});

test('parsed mixed containers preserve 4K through MP4 selection without extra auth requests', async () => {
  const calls: string[][] = [];
  const service = new YtDlpService({
    getCookieArg: () => ({ flag: '--cookies', value: 'unused-cookie.txt' }),
    getYoutubeRuntimeConfig: () => ({
      poTokenProvider: { pluginPath: 'provider', baseUrl: 'http://127.0.0.1:4416', version: '1.3.2' },
    }),
    runProcess: async (_command, args) => {
      calls.push(args);
      return result(JSON.stringify({
        id: 'BaW_jenozKc',
        formats: [
          { format_id: '137', ext: 'mp4', width: 1920, height: 1080, vcodec: 'avc1', acodec: 'none' },
          { format_id: '313', ext: 'webm', width: 3840, height: 2160, vcodec: 'vp9', acodec: 'none' },
        ],
      }));
    },
  });
  const video = (await service.resolve(VIDEO_URL)).videos[0]!;
  assert.equal(buildResolutionChoices(video.formats, 'mp4')[0]?.height, 2160);
  assert.equal(buildPresetFormatSelector('highest', 'mp4', video.formats), '313+bestaudio[ext=m4a]/313+bestaudio');
  assert.equal(calls.length, 1);
  assert.ok(calls[0]?.includes('youtube:player_client=mweb'));
  assert.equal(calls[0]?.includes('--cookies'), false);
  assert.equal(video.authentication, 'anonymous');
  assert.equal(video.accessMode, 'pot');
});

test('parsed portrait and nonstandard dimensions keep accurate quality labels', async () => {
  const service = new YtDlpService({
    runProcess: async () => result(JSON.stringify({
      id: 'BaW_jenozKc',
      formats: [
        { format_id: 'portrait', ext: 'mp4', width: 1080, height: 1920, fps: 60, vcodec: 'avc1', acodec: 'none' },
        { format_id: 'landscape', ext: 'webm', width: 2560, height: 1440, vcodec: 'vp9', acodec: 'none' },
        { format_id: 'custom', ext: 'webm', resolution: '3520x1980', vcodec: 'vp9', acodec: 'none' },
      ],
    })),
  });
  const formats = (await service.resolve(VIDEO_URL)).videos[0]!.formats;
  assert.equal(formats.find((format) => format.formatId === 'portrait')?.qualityLabel, '1080p60');
  assert.equal(formats.find((format) => format.formatId === 'custom')?.qualityLabel, '1980p');
  assert.deepEqual(formats.map((format) => format.formatId), ['custom', 'landscape', 'portrait']);
});

test('reads async proxy once per resolve and retains the same address during Cookie fallback', async () => {
  let proxyUrl = 'http://127.0.0.1:10808';
  let proxyReads = 0;
  const calls: string[][] = [];
  const service = new YtDlpService({
    getProxyUrl: async () => { proxyReads++; return proxyUrl; },
    getCookieArg: () => ({ flag: '--cookies', value: 'test-cookie.txt' }),
    runProcess: async (_command, args) => {
      calls.push(args);
      if (calls.length === 1) {
        proxyUrl = 'http://127.0.0.1:7890';
        return result('', 'Sign in to confirm you are not a bot', 1);
      }
      return result(videoJson('96', 1080));
    },
  });

  await service.resolve(VIDEO_URL);
  assert.equal(proxyReads, 1);
  for (const args of calls) {
    assert.deepEqual(args.slice(args.indexOf('--proxy'), args.indexOf('--proxy') + 2), [
      '--proxy', 'http://127.0.0.1:10808',
    ]);
  }
  await service.resolve(VIDEO_URL);
  assert.equal(proxyReads, 2);
  assert.equal(calls[2]?.[calls[2].indexOf('--proxy') + 1], 'http://127.0.0.1:7890');
  proxyUrl = '';
  await service.resolve(VIDEO_URL);
  assert.equal(proxyReads, 3);
  assert.equal(calls[3]?.includes('--proxy'), false);
});

test('an explicit direct snapshot bypasses proxy resolution for connection diagnostics', async () => {
  let observedArgs: string[] = [];
  let observedEnv: NodeJS.ProcessEnv | undefined;
  const service = new YtDlpService({
    getProxyUrl: async () => { throw new Error('proxy getter must not run'); },
    runProcess: async (_command, args, options) => {
      observedArgs = args;
      observedEnv = options?.env;
      return result(videoJson('96', 1080));
    },
  });
  await service.resolve(VIDEO_URL, 'anonymous', '');
  assert.equal(observedArgs.includes('--proxy'), false);
  assert.equal(observedArgs.includes('--ignore-config'), true);
  assert.equal(observedEnv?.no_proxy, '*');
});

test('a failed proxy read does not launch an unintended direct request', async () => {
  let launches = 0;
  const service = new YtDlpService({
    getProxyUrl: async () => { throw new Error('system proxy unavailable'); },
    runProcess: async () => { launches++; return result(videoJson('96', 1080)); },
  });
  await assert.rejects(service.resolve(VIDEO_URL), /system proxy unavailable/);
  assert.equal(launches, 0);
});

test('an unavailable manual proxy returns a specific transport error without Cookie retry', async () => {
  let launches = 0;
  let reportedUrl = '';
  const service = new YtDlpService({
    getProxyUrl: async () => 'http://127.0.0.1:10808',
    getCookieArg: () => ({ flag: '--cookies', value: 'unused-cookie.txt' }),
    onProxyFailure: (url) => { reportedUrl = url; },
    runProcess: async () => {
      launches++;
      return result('', 'ERROR: Unable to download webpage: [WinError 10061] Connection refused', 1);
    },
  });
  await assert.rejects(service.resolve(VIDEO_URL), (error: unknown) => (
    error instanceof AppError && error.code === 'NETWORK_ERROR' && /代理不可用/.test(error.message)
  ));
  assert.equal(launches, 1);
  assert.equal(reportedUrl, 'http://127.0.0.1:10808');
});
