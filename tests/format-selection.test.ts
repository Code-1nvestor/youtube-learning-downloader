import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildActualFormatChoices,
  buildPresetFormatSelector,
  buildResolutionChoices,
  formatFileSize,
} from '../client/src/utils/formats.ts';

test('actual format choices pair video-only streams with audio and infer safe containers', () => {
  const choices = buildActualFormatChoices([
    {
      formatId: '137',
      container: 'mp4',
      qualityLabel: '1080p',
      resolution: '1920x1080',
      filesize: 50 * 1024 * 1024,
      hasVideo: true,
      hasAudio: false,
      codec: 'avc1',
    },
    {
      formatId: '22',
      container: 'mp4',
      qualityLabel: '720p',
      hasVideo: true,
      hasAudio: true,
    },
    {
      formatId: '251',
      container: 'webm',
      qualityLabel: 'audio only',
      hasVideo: false,
      hasAudio: true,
      codec: 'opus',
    },
  ]);

  assert.equal(choices[0]?.selector, '137+bestaudio[ext=m4a]/137+bestaudio');
  assert.equal(choices[0]?.outputContainer, 'mp4');
  assert.equal(choices[1]?.selector, '22');
  assert.equal(choices[2]?.outputContainer, 'mp3');
  assert.match(choices[0]?.label ?? '', /50\.0 MiB/);
});

test('actual format choices ignore storyboard-like entries and duplicate IDs', () => {
  const choices = buildActualFormatChoices([
    { formatId: 'sb0', container: 'mhtml', qualityLabel: 'storyboard', hasVideo: false, hasAudio: false },
    { formatId: '22', container: 'mp4', qualityLabel: '720p', hasVideo: true, hasAudio: true },
    { formatId: '22', container: 'mp4', qualityLabel: '720p', hasVideo: true, hasAudio: true },
  ]);
  assert.deepEqual(choices.map((choice) => choice.formatId), ['22']);
  assert.equal(formatFileSize(0), '未知大小');
});

test('preset selectors prioritize resolution and require an exact explicit quality', () => {
  const formats = [
    { formatId: '137', container: 'mp4', qualityLabel: '1080p', resolution: '1920x1080', hasVideo: true, hasAudio: false },
    { formatId: '136', container: 'mp4', qualityLabel: '720p', resolution: '1280x720', hasVideo: true, hasAudio: false },
    { formatId: '401', container: 'webm', qualityLabel: '2160p', resolution: '3840x2160', hasVideo: true, hasAudio: false },
    { formatId: '251', container: 'webm', qualityLabel: 'audio only', filesize: 20_000_000, hasVideo: false, hasAudio: true },
    { formatId: '140', container: 'm4a', qualityLabel: 'audio only', filesize: 18_000_000, hasVideo: false, hasAudio: true },
  ];
  assert.equal(
    buildPresetFormatSelector('720p', 'mp4', formats),
    '136+bestaudio[ext=m4a]/136+bestaudio',
  );
  assert.equal(
    buildPresetFormatSelector('highest', 'webm', formats),
    '401+bestaudio[ext=webm]/401+bestaudio',
  );
  assert.equal(buildPresetFormatSelector('highest', 'mp4', formats), '401+bestaudio[ext=m4a]/401+bestaudio');
  assert.equal(buildPresetFormatSelector('2160p', 'mp4', formats), '401+bestaudio[ext=m4a]/401+bestaudio');
  assert.throws(() => buildPresetFormatSelector('4320p', 'webm', formats), /符合该画质/);
  assert.equal(buildPresetFormatSelector('1080p', 'mp3', formats), '251');
  assert.throws(() => buildPresetFormatSelector('highest', 'webm'), /实际格式/);
});

test('WebM presets use real formats and fall back to transcoding when cookies expose only MP4', () => {
  const nativeFormats = [
    { formatId: '401', container: 'webm', qualityLabel: '2160p', resolution: '3840x2160', hasVideo: true, hasAudio: false },
    { formatId: '251', container: 'webm', qualityLabel: 'audio only', hasVideo: false, hasAudio: true },
  ];
  const cookieFormats = [
    { formatId: '95', container: 'mp4', qualityLabel: '720p', resolution: '1280x720', hasVideo: true, hasAudio: true },
    { formatId: '94', container: 'mp4', qualityLabel: '480p', resolution: '854x480', hasVideo: true, hasAudio: true },
  ];
  const cookie4kFormats = [
    { formatId: '401-mp4', container: 'mp4', qualityLabel: '2160p', resolution: '3840x2160', hasVideo: true, hasAudio: false },
    ...cookieFormats,
  ];

  assert.equal(
    buildPresetFormatSelector('highest', 'webm', nativeFormats),
    '401+bestaudio[ext=webm]/401+bestaudio',
  );
  assert.equal(buildPresetFormatSelector('highest', 'webm', cookieFormats), '95');
  assert.equal(buildPresetFormatSelector('480p', 'webm', cookieFormats), '94');
  assert.equal(
    buildPresetFormatSelector('highest', 'webm', cookie4kFormats),
    '401-mp4+bestaudio[ext=webm]/401-mp4+bestaudio',
  );
  assert.deepEqual(
    buildResolutionChoices(cookie4kFormats, 'webm')[0],
    { value: 'highest', height: 2160, label: '最高（2160p · 3840x2160，转换为 WebM（可能转码））' },
  );
  assert.deepEqual(
    buildResolutionChoices(cookieFormats, 'webm').map((choice) => [choice.value, choice.label]),
    [
      ['highest', '最高（720p · 1280x720，转换为 WebM（可能转码））'],
      ['720p', '720p · 1280x720，转换为 WebM（可能转码）'],
      ['480p', '480p · 854x480，转换为 WebM（可能转码）'],
    ],
  );
});

test('resolution choices expose every real resolution and mark conversion per quality', () => {
  const formats = [
    { formatId: '401', container: 'webm', qualityLabel: '2160p', resolution: '3840x2160', hasVideo: true, hasAudio: false },
    { formatId: '399', container: 'mp4', qualityLabel: '1080p', resolution: '1920x1080', hasVideo: true, hasAudio: false },
    { formatId: '251', container: 'webm', qualityLabel: 'audio only', hasVideo: false, hasAudio: true },
  ];

  assert.deepEqual(
    buildResolutionChoices(formats, 'webm').map((choice) => [choice.value, choice.label]),
    [
      ['highest', '最高（2160p · 3840x2160）'],
      ['2160p', '2160p · 3840x2160'],
      ['1080p', '1080p · 1920x1080，转换为 WebM（可能转码）'],
    ],
  );
  assert.deepEqual(
    buildResolutionChoices(formats, 'mp4').map((choice) => choice.value),
    ['highest', '2160p', '1080p'],
  );
  assert.match(buildResolutionChoices(formats, 'mp4')[0]?.label ?? '', /转换为 MP4/);
  assert.doesNotMatch(buildResolutionChoices(formats, 'mp4')[2]?.label ?? '', /转换/);
});

test('same-resolution native streams win without hiding a higher foreign stream', () => {
  const formats = [
    { formatId: 'web4k', container: 'webm', qualityLabel: '2160p', hasVideo: true, hasAudio: true },
    { formatId: 'mp4k', container: 'mp4', qualityLabel: '2160p', hasVideo: true, hasAudio: false },
    { formatId: 'mp1080', container: 'mp4', qualityLabel: '1080p', hasVideo: true, hasAudio: true },
  ];
  assert.equal(buildPresetFormatSelector('highest', 'mp4', formats), 'mp4k+bestaudio[ext=m4a]/mp4k+bestaudio');
  assert.equal(buildPresetFormatSelector('highest', 'webm', formats), 'web4k');
  assert.equal(buildPresetFormatSelector('1080p', 'mp4', formats), 'mp1080');
});

test('portrait 1080x1920 stays 1080p and exact dimensions are visible', () => {
  const formats = [
    { formatId: 'portrait', container: 'mp4', qualityLabel: '1920p', resolution: '1080x1920', hasVideo: true, hasAudio: true },
    { formatId: 'landscape', container: 'webm', qualityLabel: '1440p', resolution: '2560x1440', hasVideo: true, hasAudio: true },
  ];
  const choices = buildResolutionChoices(formats, 'mp4');
  assert.deepEqual(choices.map((choice) => choice.value), ['highest', '1440p', '1080p']);
  assert.equal(buildPresetFormatSelector('highest', 'mp4', formats), 'landscape');
  assert.equal(buildPresetFormatSelector('1080p', 'mp4', formats), 'portrait');
  assert.match(choices[2]?.label ?? '', /1080x1920/);
  assert.match(buildActualFormatChoices(formats)[0]?.label ?? '', /1080x1920/);
});

test('nonstandard dimensions are displayed exactly without rounding to K labels', () => {
  const formats = [
    { formatId: 'custom', container: 'webm', qualityLabel: '1980p', resolution: '3520x1980', hasVideo: true, hasAudio: true },
  ];
  assert.equal(buildResolutionChoices(formats, 'webm')[1]?.label, '1980p · 3520x1980');
  assert.throws(() => buildPresetFormatSelector('2160p', 'webm', formats), /符合该画质/);
});

test('an explicit quality never falls back to a lower or unknown-resolution track', () => {
  const formats = [
    { formatId: 'unknown', container: 'mp4', qualityLabel: 'unknown', hasVideo: true, hasAudio: true },
    { formatId: 'low', container: 'mp4', qualityLabel: '720p', hasVideo: true, hasAudio: true },
  ];
  assert.throws(() => buildPresetFormatSelector('1080p', 'mp4', formats), /符合该画质/);
  assert.equal(buildPresetFormatSelector('highest', 'mp4', formats), 'low');
});
