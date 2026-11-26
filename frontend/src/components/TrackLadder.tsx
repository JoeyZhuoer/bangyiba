import { SONG_CLIP_SECONDS, SONG_STAGES, TRACKS } from '../../../dist/audio.mjs';
import type { Track } from '../types';

/** 鼓 → +贝斯 → +吉他：已经加入的音轨点亮，读屏读出当前组合。 */
export default function TrackLadder({ stage, ready = true, seconds = SONG_CLIP_SECONDS }: { stage: number; ready?: boolean; seconds?: number }) {
  const tracks = SONG_STAGES[SONG_STAGES.length - 1] as readonly Track[];
  if (!ready) return <p className="track-ladder-note">音轨准备中</p>;
  return <ol className="track-ladder" aria-label={'当前音轨：' + (SONG_STAGES[stage] as readonly Track[]).map(track => TRACKS[track]).join('、') + '，' + seconds + ' 秒'}>
    {tracks.map((track, index) => <li key={track} data-on={index <= stage || undefined} aria-hidden="true">
      {index > 0 && '+ '}{TRACKS[track]}
    </li>)}
    <li className="track-ladder-time" aria-hidden="true">{seconds} 秒</li>
  </ol>;
}

