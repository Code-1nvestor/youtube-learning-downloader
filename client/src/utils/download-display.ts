import type { DownloadTask, VideoFormat } from '../api';
import { formatFileSize } from './formats';

export function estimateDownloadSize(formats: VideoFormat[], selector: string, container: string) {
  const direct = formats.find(format => format.formatId === selector);
  const pair = /^([^+]+)\+bestaudio\[ext=(webm|m4a)\]\/\1\+bestaudio$/.exec(selector);
  const video = direct ?? formats.find(format => format.formatId === pair?.[1]);
  let audio: VideoFormat[] = [];
  if (!direct && pair) {
    const candidates = formats.filter(format => format.hasAudio && !format.hasVideo);
    const preferred = candidates.filter(format => format.container === pair[2]);
    audio = preferred.length ? preferred : candidates;
  }
  const validSize = (format: VideoFormat) => Number.isFinite(format.filesize) && (format.filesize ?? 0) > 0;
  if (!video || !validSize(video) || (!direct && (!pair || !audio.length || !audio.every(validSize)))) {
    return { estimatedBytes: 0, materialText: '预计下载素材：大小未知', fileText: '预计文件大小：未知，待下载后确定' };
  }
  const sizes = audio.map(format => format.filesize!);
  const lower = video.filesize! + (sizes.length ? Math.min(...sizes) : 0);
  const upper = video.filesize! + (sizes.length ? Math.max(...sizes) : 0);
  if (!Number.isSafeInteger(Math.ceil(upper))) {
    return { estimatedBytes: 0, materialText: '预计下载素材：大小未知', fileText: '预计文件大小：未知，待下载后确定' };
  }
  const size = lower === upper ? formatFileSize(upper) : `${formatFileSize(lower)}～${formatFileSize(upper)}`;
  const native = video.container === container
    && (!['mp3', 'm4a'].includes(container) || !video.hasVideo)
    && audio.every(format => format.container === (container === 'mp4' ? 'm4a' : container));
  return {
    // Use the upper end for the existing disk-space reservation. Never change the selector.
    estimatedBytes: Math.ceil(upper),
    materialText: `预计下载素材：约 ${size}${audio.length ? '（视频＋音频）' : ''}`,
    fileText: native ? `预计文件大小：约 ${size}（封装及字幕可能使大小变化）`
      : '预计文件大小：转码后大小不确定；上方为源素材大小',
  };
}

export function describeTaskProgress(task: Pick<DownloadTask, 'status' | 'phase' | 'progress' | 'totalBytes'>) {
  const labels = { preparing: '正在准备下载', 'downloading-video': '视频下载', 'downloading-audio': '音频下载', merging: '正在合并音视频', 'post-processing': '正在后处理', completed: '已完成' };
  if (task.status === 'completed') return { label: '已完成', percent: 100 };
  const phase = task.phase ?? 'preparing';
  const transferring = phase === 'downloading-video' || phase === 'downloading-audio';
  const percent = transferring && Number.isFinite(task.totalBytes) && task.totalBytes > 0 && Number.isFinite(task.progress)
    ? Math.floor(Math.max(0, Math.min(100, task.progress))) : undefined;
  return { label: labels[phase], percent };
}

export function videoLink(videoId: string): string {
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error('视频编号无效，无法复制链接');
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export async function copyVideoLink(videoId: string, clipboard: { writeText: (text: string) => Promise<void> } | undefined) {
  const url = videoLink(videoId);
  if (!clipboard) throw new Error('当前环境不支持复制，请在桌面版中重试');
  try { await clipboard.writeText(url); }
  catch { throw new Error('复制失败，请允许剪贴板写入后重试'); }
}
