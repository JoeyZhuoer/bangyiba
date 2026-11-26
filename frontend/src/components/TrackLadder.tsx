import { SONG_CLIP_SECONDS, TRACKS } from '../../../dist/audio.mjs';
import type { Track } from '../types';

export default function TrackLadder({
  activeTracks, ready = activeTracks.length > 0, seconds = SONG_CLIP_SECONDS,
}: { activeTracks: readonly Track[]; ready?: boolean; seconds?: number }) {
  if (!ready) return <p className="track-ladder-note">音轨准备中</p>;
  return <ol className="track-ladder" aria-label={'当前音轨：' + activeTracks.map(track => TRACKS[track]).join('、') + '，' + seconds + ' 秒'}>
    {activeTracks.map((track, index) => <li key={track} data-on aria-hidden="true">
      {index > 0 && '+ '}{TRACKS[track]}
    </li>)}
    <li className="track-ladder-time" aria-hidden="true">{seconds} 秒</li>
  </ol>;
}
