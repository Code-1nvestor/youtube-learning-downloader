import { useState } from 'react';
import { useStore } from '../store';
import { copyVideoLink } from '../utils/download-display';

export function CopyVideoLink({ videoId }: { videoId: string }) {
  const notify = useStore(state => state.notify);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    try { await copyVideoLink(videoId, navigator.clipboard); notify('视频链接已复制'); }
    catch (error) { notify(error instanceof Error ? error.message : '复制失败'); }
    finally { setBusy(false); }
  };
  return <button type="button" onClick={() => void copy()} disabled={busy}
    className="text-xs text-primary-600 dark:text-primary-400 hover:underline disabled:opacity-40"
    title="复制原视频的 YouTube 链接">{busy ? '复制中…' : '复制视频链接'}</button>;
}
