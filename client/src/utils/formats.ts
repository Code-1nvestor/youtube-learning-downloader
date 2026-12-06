import type { VideoFormat } from '../api';

export type OutputContainer = 'mp4' | 'webm' | 'mp3' | 'm4a';

export interface ActualFormatChoice {
  formatId: string;
  selector: string;
  outputContainer: OutputContainer;
  label: string;
  format: VideoFormat;
}

export interface ResolutionChoice {
  value: string;
  height?: number;
  label: string;
}

export function buildActualFormatChoices(formats: VideoFormat[]): ActualFormatChoice[] {
  const seen = new Set<string>();
  const choices: ActualFormatChoice[] = [];

  for (const format of formats) {
    if (seen.has(format.formatId) || (!format.hasVideo && !format.hasAudio)) continue;
    const outputContainer = inferOutputContainer(format);
    if (!outputContainer) continue;
    seen.add(format.formatId);
    choices.push({
      formatId: format.formatId,
      selector: format.hasVideo && !format.hasAudio
        ? buildVideoAndAudioSelector(format.formatId, outputContainer)
        : format.formatId,
      outputContainer,
      label: formatChoiceLabel(format, outputContainer),
      format,
    });
  }

  return choices;
}

export function buildPresetFormatSelector(
  quality: string,
  container: string,
  formats: VideoFormat[] = [],
): string {
  if (formats.length === 0) {
    throw new Error('尚未加载实际格式，不能创建可能降画质的下载任务');
  }

  if (container === 'mp3' || container === 'm4a') {
    const audio = selectBestAudioFormat(formats, container === 'm4a' ? 'm4a' : undefined)
      ?? selectBestAudioFormat(formats);
    if (!audio) throw new Error('当前视频没有可用音频格式');
    return audio.formatId;
  }

  const height = parseQualityHeight(quality);
  const preferredContainer = container === 'webm' ? 'webm' : 'mp4';
  const actualFormat = selectBestVideoFormat(formats, height, preferredContainer);
  if (!actualFormat) throw new Error('当前视频没有符合该画质的实际视频格式');
  return actualFormat.hasAudio
    ? actualFormat.formatId
    : buildVideoAndAudioSelector(actualFormat.formatId, preferredContainer);
}

export function buildResolutionChoices(
  formats: VideoFormat[],
  container: string,
): ResolutionChoice[] {
  const compatibleContainer = container.toLowerCase();
  const eligibleFormats = formats.filter((format) => format.hasVideo);
  const heights = new Set<number>();
  for (const format of eligibleFormats) {
    const height = formatHeight(format);
    if (height && height > 0) heights.add(height);
  }
  const sorted = [...heights].sort((a, b) => b - a);
  const max = sorted[0];
  const labelFor = (height: number): string => {
    const matching = eligibleFormats.filter((format) => formatHeight(format) === height);
    const dimensions = [...new Set(matching.map((format) => format.resolution).filter(Boolean))];
    const native = matching.some((format) => format.container.toLowerCase() === compatibleContainer);
    const conversion = !native && (compatibleContainer === 'webm' || compatibleContainer === 'mp4')
      ? `，转换为 ${compatibleContainer === 'webm' ? 'WebM' : 'MP4'}（可能转码）`
      : '';
    return `${height}p${dimensions.length ? ` · ${dimensions.join(' / ')}` : ''}${conversion}`;
  };
  return [
    {
      value: 'highest',
      ...(max ? { height: max } : {}),
      label: max ? `最高（${labelFor(max)}）` : '最高（解析后确定实际分辨率）',
    },
    ...sorted.map((height) => ({
      value: `${height}p`,
      height,
      label: labelFor(height),
    })),
  ];
}

function selectBestAudioFormat(
  formats: VideoFormat[],
  container?: string,
): VideoFormat | undefined {
  return formats
    .filter((format) => (
      format.hasAudio
      && !format.hasVideo
      && (!container || format.container.toLowerCase() === container)
    ))
    .sort((a, b) => (b.filesize ?? 0) - (a.filesize ?? 0))[0];
}

function selectBestVideoFormat(
  formats: VideoFormat[],
  targetHeight?: number,
  container?: string,
): VideoFormat | undefined {
  return formats
    .filter((format) => {
      if (!format.hasVideo) return false;
      const height = formatHeight(format);
      return targetHeight === undefined || height === targetHeight;
    })
    .sort((a, b) => {
      const heightDiff = (formatHeight(b) ?? 0) - (formatHeight(a) ?? 0);
      if (heightDiff !== 0) return heightDiff;
      const containerDiff = Number(b.container.toLowerCase() === container)
        - Number(a.container.toLowerCase() === container);
      if (containerDiff !== 0) return containerDiff;
      return Number(b.hasAudio) - Number(a.hasAudio);
    })[0];
}

function buildVideoAndAudioSelector(
  videoFormatId: string,
  outputContainer: OutputContainer,
): string {
  if (outputContainer === 'webm') {
    return `${videoFormatId}+bestaudio[ext=webm]/${videoFormatId}+bestaudio`;
  }
  return `${videoFormatId}+bestaudio[ext=m4a]/${videoFormatId}+bestaudio`;
}

function inferOutputContainer(format: VideoFormat): OutputContainer | null {
  const container = format.container.toLowerCase();
  if (format.hasVideo) {
    if (container === 'mp4' || container === 'webm') return container;
    return null;
  }
  if (container === 'm4a' || container === 'mp3') return container;
  return 'mp3';
}

function parseQualityHeight(quality: string): number | undefined {
  const match = /^(\d{3,4})p$/.exec(quality);
  if (!match?.[1]) return undefined;
  const height = Number.parseInt(match[1], 10);
  return Number.isFinite(height) && height > 0 ? height : undefined;
}

function formatHeight(format: VideoFormat): number | undefined {
  // Use the short edge for portrait videos as yt-dlp does for resolution sorting.
  const resolutionMatch = /^(\d+)x(\d+)$/i.exec(format.resolution ?? '');
  if (resolutionMatch?.[1] && resolutionMatch[2]) {
    const shortEdge = Math.min(Number(resolutionMatch[1]), Number(resolutionMatch[2]));
    if (shortEdge > 0) return shortEdge;
  }
  const qualityMatch = /(\d{3,4})p/i.exec(format.qualityLabel);
  return qualityMatch?.[1] ? Number.parseInt(qualityMatch[1], 10) : undefined;
}

function formatChoiceLabel(format: VideoFormat, outputContainer: OutputContainer): string {
  const streamType = format.hasVideo
    ? format.hasAudio ? '音视频' : '视频 + 自动配音频'
    : '仅音频';
  const size = format.filesize ? ` · ${formatFileSize(format.filesize)}` : '';
  const codec = format.codec ? ` · ${format.codec}` : '';
  const dimensions = format.hasVideo && format.resolution ? ` · ${format.resolution}` : '';
  return `${format.qualityLabel}${dimensions} · ${streamType} · ${outputContainer.toUpperCase()}${codec}${size} · ID ${format.formatId}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '未知大小';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
}
