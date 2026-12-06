import assert from 'node:assert/strict';
import test from 'node:test';
import { copyVideoLink, describeTaskProgress, estimateDownloadSize } from '../client/src/utils/download-display.ts';
import { buildPresetFormatSelector } from '../client/src/utils/formats.ts';
import type { VideoFormat } from '../client/src/api.ts';

const mib = 1024 * 1024;
const video: VideoFormat = { formatId: '315', container: 'webm', qualityLabel: '2160p', hasVideo: true, hasAudio: false, filesize: 100 * mib };
const audio: VideoFormat = { formatId: '251', container: 'webm', qualityLabel: 'audio only', hasVideo: false, hasAudio: true, filesize: 10 * mib };
const selector = '315+bestaudio[ext=webm]/315+bestaudio';

test('estimates video plus audio without changing the format selector', () => {
  const result = estimateDownloadSize([video, audio], selector, 'webm');
  assert.equal(result.estimatedBytes, 110 * mib);
  assert.match(result.fileText, /110.0 MiB/);
  assert.match(result.materialText, /视频＋音频/);
});

test('audio choices produce a range and reserve its upper estimate', () => {
  const result = estimateDownloadSize([video, audio, { ...audio, formatId: '250', filesize: 5 * mib }], selector, 'webm');
  assert.equal(result.estimatedBytes, 110 * mib);
  assert.match(result.fileText, /105.0 MiB～110.0 MiB/);
});

test('missing or invalid track sizes never become a partial total', () => {
  for (const filesize of [undefined, 0, -1, NaN, Infinity]) {
    assert.equal(estimateDownloadSize([video, { ...audio, filesize }], selector, 'webm').estimatedBytes, 0);
  }
  assert.equal(estimateDownloadSize([video], selector, 'webm').estimatedBytes, 0);
  assert.equal(estimateDownloadSize([video, audio], 'bestvideo+bestaudio', 'webm').estimatedBytes, 0);
});

test('muxed streams are counted once and audio-only conversion is marked uncertain', () => {
  const muxed = { ...video, hasAudio: true };
  assert.equal(estimateDownloadSize([muxed, audio], '315', 'webm').estimatedBytes, 100 * mib);
  assert.match(estimateDownloadSize([audio], '251', 'mp3').fileText, /转码后大小不确定/);
  assert.match(estimateDownloadSize([video, audio], selector, 'mp4').fileText, /转码后大小不确定/);
});

test('audio container preference and fallback follow the original selector', () => {
  const m4a = { ...audio, formatId: '140', container: 'm4a', filesize: 8 * mib };
  const mp4 = { ...video, container: 'mp4' };
  const selected = '315+bestaudio[ext=m4a]/315+bestaudio';
  assert.equal(estimateDownloadSize([mp4, m4a, { ...audio, filesize: undefined }], selected, 'mp4').estimatedBytes, 108 * mib);
  assert.equal(estimateDownloadSize([mp4, audio], selected, 'mp4').estimatedBytes, 110 * mib);
});

test('preset quality changes recalculate sizes from the selected video', () => {
  const formats = [video, { ...video, formatId: '248', qualityLabel: '1080p', filesize: 40 * mib }, audio];
  const estimate = (quality: string) => estimateDownloadSize(formats, buildPresetFormatSelector(quality, 'webm', formats), 'webm').estimatedBytes;
  assert.equal(estimate('highest'), 110 * mib);
  assert.equal(estimate('1080p'), 50 * mib);
});

test('phase progress never presents merging or preparation as finished', () => {
  for (const phase of ['preparing', 'merging', 'post-processing'] as const) {
    assert.equal(describeTaskProgress({ status: 'downloading', phase, progress: 100, totalBytes: mib }).percent, undefined);
  }
  assert.deepEqual(describeTaskProgress({ status: 'downloading', phase: 'downloading-audio', progress: 42.8, totalBytes: mib }), { label: '音频下载', percent: 42 });
  assert.equal(describeTaskProgress({ status: 'downloading', phase: 'downloading-video', progress: 99, totalBytes: 0 }).percent, undefined);
  assert.equal(describeTaskProgress({ status: 'completed', phase: 'merging', progress: 5, totalBytes: 0 }).percent, 100);
});

test('paused progress is retained and invalid percentages cannot escape bounds', () => {
  const task = { status: 'paused', phase: 'downloading-video', totalBytes: mib } as const;
  assert.equal(describeTaskProgress({ ...task, progress: 99.9 }).percent, 99);
  assert.equal(describeTaskProgress({ ...task, progress: -5 }).percent, 0);
  assert.equal(describeTaskProgress({ ...task, progress: 105 }).percent, 100);
  assert.equal(describeTaskProgress({ ...task, progress: NaN }).percent, undefined);
});

test('copy writes only a canonical link and reports unavailable or denied clipboard', async () => {
  const writes: string[] = [];
  const clipboard = { writeText: async (text: string) => { writes.push(text); } };
  await copyVideoLink('testvideo01', clipboard);
  assert.deepEqual(writes, ['https://www.youtube.com/watch?v=testvideo01']);
  await assert.rejects(copyVideoLink('invalid?secret', clipboard), /编号无效/);
  assert.equal(writes.length, 1);
  await assert.rejects(copyVideoLink('testvideo01', undefined), /不支持复制/);
  await assert.rejects(copyVideoLink('testvideo01', { writeText: async () => { throw new Error('denied'); } }), /允许剪贴板写入/);
});
