import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { TaskProgress } from '../client/src/components/TaskProgress.tsx';
import type { DownloadTask } from '../client/src/api.ts';

const clientRequire = createRequire(new URL('../client/package.json', import.meta.url));
// Root tsx tests use classic JSX; Vite uses the automatic JSX runtime in production.
Object.assign(globalThis, { React: clientRequire('react') });
const { createElement } = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');
const base = { status: 'downloading', phase: 'downloading-video', progress: 42, downloadedBytes: 42 * 1024, totalBytes: 100 * 1024, speed: '1 MiB/s', eta: '00:10' } as DownloadTask;
const render = (overrides: Partial<DownloadTask>) => renderToStaticMarkup(createElement(TaskProgress, { task: { ...base, ...overrides } })) as string;

test('progress view identifies the current track and reports unknown totals without fake percent', () => {
  const known = render({});
  assert.match(known, /视频下载 42%/);
  assert.match(known, /42.0 KiB/);
  assert.match(known, /100.0 KiB/);
  assert.match(known, /aria-valuenow="42"/);
  const unknown = render({ totalBytes: 0 });
  assert.match(unknown, /进度未知/);
  assert.match(unknown, /总大小未知/);
  assert.doesNotMatch(unknown, /aria-valuenow=/);
});

test('merge and completion views do not misreport the last track size or speed', () => {
  const merging = render({ phase: 'merging', progress: 100 });
  assert.match(merging, /正在合并音视频/);
  assert.doesNotMatch(merging, /aria-valuenow=|当前轨道|1 MiB\/s/);
  const completed = render({ status: 'completed', phase: 'downloading-audio' });
  assert.match(completed, /已完成 100%/);
  assert.doesNotMatch(completed, /当前轨道|1 MiB\/s/);
  assert.doesNotMatch(render({ status: 'paused' }), /animate-pulse|1 MiB\/s/);
});
