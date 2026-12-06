import assert from 'node:assert/strict';
import test from 'node:test';
import type { RunProcessOptions } from '../server/core/process.ts';
import { AppError } from '../server/types/errors.ts';
import {
  buildBrowserProcessSnapshotArgs,
  buildBrowserCookieSnapshotArgs,
  detectBrowserRunning,
  exportBrowserCookieSnapshot,
  OFFICIAL_COOKIE_TEST_VIDEO,
  parseBrowserProcessSnapshot,
} from '../server/services/browser-cookie-snapshot.ts';

test('snapshot export targets only the official video and writes a Cookie file', () => {
  const args = buildBrowserCookieSnapshotArgs('chrome', 'C:\\Temp\\snapshot.txt', 'deno.exe', 'http://127.0.0.1:7890');
  assert.deepEqual(args.slice(0, 4), ['--cookies-from-browser', 'chrome', '--cookies', 'C:\\Temp\\snapshot.txt']);
  assert.ok(args.includes('deno:deno.exe'));
  assert.ok(args.includes('--proxy'));
  assert.equal(args.at(-1), OFFICIAL_COOKIE_TEST_VIDEO);
});

test('snapshot export never exposes yt-dlp stderr in its public error', async () => {
  await assert.rejects(
    exportBrowserCookieSnapshot({
      binary: 'yt-dlp',
      browser: 'chrome',
      outputPath: 'snapshot.txt',
      run: async () => ({
        stdout: '',
        stderr: 'unclassified secret-cookie-value',
        exitCode: 1,
        durationMs: 1,
      }),
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /secret-cookie-value/);
      return true;
    },
  );
});

test('browser process snapshot ignores exited records and Chrome crashpad only', () => {
  assert.equal(parseBrowserProcessSnapshot(JSON.stringify([
    {
      processId: 100,
      hasExited: false,
      commandLine: 'chrome.exe --type=crashpad-handler --database=C:\\Crashpad',
    },
    {
      processId: 101,
      hasExited: true,
      commandLine: 'chrome.exe --restore-last-session',
    },
  ])), false);
});

test('browser process snapshot blocks every other live or uncertain Chrome process', () => {
  assert.equal(parseBrowserProcessSnapshot(JSON.stringify([
    { processId: 100, hasExited: false, commandLine: 'chrome.exe --type=renderer' },
  ])), true);
  assert.equal(parseBrowserProcessSnapshot(JSON.stringify([
    { processId: 101, hasExited: false, commandLine: null },
  ])), true);
  assert.equal(parseBrowserProcessSnapshot(JSON.stringify([
    { processId: 102, commandLine: 'chrome.exe' },
  ])), true);
});

test('browser process snapshot handles empty and malformed PowerShell output safely', () => {
  assert.equal(parseBrowserProcessSnapshot('[]'), false);
  assert.equal(parseBrowserProcessSnapshot(''), false);
  assert.equal(parseBrowserProcessSnapshot('{broken json'), undefined);
  assert.equal(parseBrowserProcessSnapshot('{}'), undefined);
});

test('Windows browser detection requests structured process state without a shell', {
  skip: process.platform !== 'win32',
}, async () => {
  let observedCommand = '';
  let observedArgs: string[] = [];
  const detected = await detectBrowserRunning('chrome', async (command, args) => {
    observedCommand = command;
    observedArgs = args;
    return {
      stdout: JSON.stringify([
        { processId: 100, hasExited: false, commandLine: 'chrome.exe --type=crashpad-handler' },
      ]),
      stderr: '',
      exitCode: 0,
      durationMs: 1,
    };
  });

  assert.equal(detected, false);
  assert.equal(observedCommand, 'powershell.exe');
  assert.deepEqual(observedArgs.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
  assert.match(observedArgs.at(-1) ?? '', /Get-Process -Name 'chrome'/);
  assert.match(observedArgs.at(-1) ?? '', /Get-CimInstance Win32_Process/);
});

test('browser process snapshot command uses only the mapped process name', () => {
  const args = buildBrowserProcessSnapshotArgs('chrome');
  assert.equal(args.at(0), '-NoLogo');
  assert.match(args.at(-1) ?? '', /ConvertTo-Json -Compress/);
});

test('Cookie snapshot export reads an async proxy for every export and keeps direct access explicit', async () => {
  let proxyUrl = 'http://127.0.0.1:10808';
  let observedEnv: NodeJS.ProcessEnv | undefined;
  const calls: string[][] = [];
  const options = {
    binary: 'yt-dlp', browser: 'chrome' as const, outputPath: 'snapshot.txt',
    getProxyUrl: async () => proxyUrl,
    run: async (_command: string, args: string[], processOptions?: RunProcessOptions) => {
      calls.push(args);
      observedEnv = processOptions?.env;
      return { stdout: '', stderr: '', exitCode: 0, durationMs: 1 };
    },
  };
  await exportBrowserCookieSnapshot(options);
  proxyUrl = '';
  await exportBrowserCookieSnapshot(options);
  assert.equal(calls[0]?.[calls[0].indexOf('--proxy') + 1], 'http://127.0.0.1:10808');
  assert.equal(calls[1]?.includes('--proxy'), false);
  assert.equal(calls[1]?.includes('--ignore-config'), true);
  assert.equal(observedEnv?.no_proxy, '*');
  assert.equal(buildBrowserCookieSnapshotArgs('chrome', 'snapshot.txt', undefined, '').includes('--proxy'), false);
});

test('Cookie export reports unavailable proxy instead of requesting a new browser login', async () => {
  let reports = 0;
  await assert.rejects(exportBrowserCookieSnapshot({
    binary: 'fake-yt-dlp', browser: 'chrome', outputPath: 'snapshot.txt', proxyUrl: 'http://127.0.0.1:10808',
    onProxyFailure: () => { reports++; },
    run: async () => ({ stdout: '', stderr: 'ERROR: Connection refused', exitCode: 1, durationMs: 1 }),
  }), (error: unknown) => error instanceof AppError && error.code === 'NETWORK_ERROR' && /代理不可用/.test(error.message));
  assert.equal(reports, 1);
});
