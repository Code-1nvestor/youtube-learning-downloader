import type { DownloadTask } from '../api';
import { describeTaskProgress } from '../utils/download-display';
import { formatFileSize } from '../utils/formats';

export function TaskProgress({ task }: { task: DownloadTask }) {
  const { label, percent } = describeTaskProgress(task);
  const transferring = task.status !== 'completed' && (task.phase === 'downloading-video' || task.phase === 'downloading-audio');
  const active = task.status === 'downloading';
  const amount = (value: number) => Number.isFinite(value) && value > 0 ? formatFileSize(value) : '0 B';
  return <div className="mt-1.5 space-y-1 text-xs text-gray-500 dark:text-gray-400">
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      <span>{label}{percent !== undefined ? ` ${percent}%` : transferring ? ' · 进度未知' : ''}</span>
      {transferring && <span>当前轨道：{amount(task.downloadedBytes)} / {task.totalBytes > 0 ? amount(task.totalBytes) : '总大小未知'}</span>}
      {active && transferring && task.speed && <span>{task.speed}</span>}
      {active && transferring && task.eta && <span>当前轨道剩余 {task.eta}</span>}
    </div>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      aria-valuetext={percent === undefined ? label : `${label} ${percent}%`}
      className="h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
      <div className={`h-full bg-primary-500 rounded-full ${percent === undefined && active ? 'animate-pulse' : ''}`}
        style={{ width: percent === undefined ? '33%' : `${percent}%` }} />
    </div>
  </div>;
}
