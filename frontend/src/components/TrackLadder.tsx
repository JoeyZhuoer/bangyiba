import { SONG_CLIP_SECONDS, TRACKS } from '../../../dist/audio.mjs';
import { useI18n, type Messages } from '../i18n';
import type { Track } from '../types';

const messages: Messages = {
  '当前音轨：{tracks}，{length}': ['再生パート：{tracks}、{length}', 'Current tracks: {tracks}, {length}'],
};

export default function TrackLadder({
  activeTracks, ready = activeTracks.length > 0, seconds = SONG_CLIP_SECONDS,
}: { activeTracks: readonly Track[]; ready?: boolean; seconds?: number }) {
  const { t, language } = useI18n(messages);
  if (!ready) return <p className="track-ladder-note">{t('音轨准备中')}</p>;
  const length = t('{count} 秒', { count: seconds });
  const tracks = activeTracks.map(track => t(TRACKS[track])).join(language === 'en' ? ', ' : '、');
  return <ol className="track-ladder" aria-label={t('当前音轨：{tracks}，{length}', { tracks, length })}>
    {activeTracks.map((track, index) => <li key={track} data-on aria-hidden="true">
      {index > 0 && '+ '}{t(TRACKS[track])}
    </li>)}
    <li className="track-ladder-time" aria-hidden="true">{length}</li>
  </ol>;
}
