import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DownloadService } from '../server/services/download.service.ts';
import type { DownloadTask } from '../server/types/download.ts';

for (const scenario of ['success', 'missing', 'wrong-id', 'cancel', 'cookie-removed', 'network', 'broad-selector']) {
  test(`Cookie client fallback: ${scenario}`, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fallback-test-'));
    const controller = new AbortController();
    let cookie = true;
    let proxyReads = 0;
    const calls: string[][] = [];
    const task: DownloadTask = {
      id: 'fallback-test', videoId: 'testvideo01', title: 'test',
      formatId: scenario === 'broad-selector' ? 'bestvideo+bestaudio/best' : '315+bestaudio[ext=webm]/315+bestaudio',
      authentication: 'anonymous', accessMode: 'pot', container: 'webm',
      outputPath: path.join(root, 'output.webm'), subtitleLangs: [], subtitleMode: 'none', autoSubtitle: false,
      status: 'queued', progress: 0, speed: '', eta: '', downloadedBytes: 0, totalBytes: 0,
      estimatedBytes: 0, retryCount: 0, maxRetries: 2, createdAt: new Date().toISOString(),
    };
    const original = structuredClone(task);
    const service = new DownloadService({
      binary: 'fake', tempRootPath: root, getAvailableDiskBytes: () => 1e12,
      getProxyUrl: () => { proxyReads++; return 'http://127.0.0.1:10808'; },
      getCookieArg: () => cookie ? { flag: '--cookies', value: 'private.txt' } : undefined,
      getYoutubeRuntimeConfig: () => ({ poTokenProvider: { pluginPath: 'plugin', baseUrl: 'http://127.0.0.1:4416', version: 'test' } }),
      runProcessStreaming: async (_command, args) => {
        calls.push(args);
        let stderr = '';
        let stdout = '';
        if (calls.length === 1) stderr = 'Sign in to confirm you are not a bot';
        if (calls.length === 2) stderr = scenario === 'network' ? 'Connection refused' : 'Requested format is not available';
        if (calls.length === 3) {
          stdout = scenario === 'wrong-id' ? 'other' : task.videoId;
          if (scenario === 'missing') stderr = 'Requested format is not available';
          if (scenario === 'cancel') controller.abort();
          if (scenario === 'cookie-removed') cookie = false;
        }
        return { stdout, stderr, exitCode: stderr ? 1 : 0, durationMs: 1 };
      },
    });
    fs.mkdirSync(service.getTaskTempPath(task));
    const part = path.join(service.getTaskTempPath(task), 'keep.part');
    fs.writeFileSync(part, 'partial');
    try {
      const execution = service.download(task, controller.signal, { onProgress: () => {} });
      if (scenario === 'success') await execution;
      else await assert.rejects(execution);
      assert.equal(calls.length, scenario === 'success' ? 4 : ['network', 'broad-selector'].includes(scenario) ? 2 : 3);
      assert.equal(proxyReads, 2);
      for (const args of calls) {
        assert.equal(args[args.indexOf('-f') + 1], task.formatId);
        assert.equal(args[args.indexOf('--proxy') + 1], 'http://127.0.0.1:10808');
      }
      if (calls[2]) {
        assert.ok(calls[2].includes('--simulate'));
        assert.equal(calls[2].includes('youtube:player_client=mweb'), false);
      }
      if (calls[3]) assert.equal(calls[3].includes('--simulate'), false);
      assert.deepEqual(task, original);
      assert.equal(fs.existsSync(part), scenario !== 'success');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}
