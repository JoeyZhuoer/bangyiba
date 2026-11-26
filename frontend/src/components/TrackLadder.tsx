import { SONG_CLIP_SECONDS, SONG_STAGES, TRACKS } from '../../../dist/audio.mjs';
import type { Track } from '../types';

export default function TrackLadder({
  activeTracks, ready = activeTracks.length > 0, seconds = SONG_CLIP_SECONDS, staged = true,
}: { activeTracks: readonly Track[]; ready?: boolean; seconds?: number; staged?: boolean }) {
  const tracks = staged ? SONG_STAGES[SONG_STAGES.length - 1] as readonly Track[] : activeTracks;
  if (!ready) return <p className="track-ladder-note">音轨准备中</p>;
  return <ol className="track-ladder" aria-label={'当前音轨：' + activeTracks.map(track => TRACKS[track]).join('、') + '，' + seconds + ' 秒'}>
    {tracks.map((track, index) => <li key={track} data-on={activeTracks.includes(track) || undefined} aria-hidden="true">
      {index > 0 && '+ '}{TRACKS[track]}
    </li>)}
    <li className="track-ladder-time" aria-hidden="true">{seconds} 秒</li>
  </ol>;
}
