import { TRACKS } from '../../../dist/audio.mjs';
import { useI18n, type Messages } from '../i18n';
import type { Track } from '../types';

const messages: Messages = {
  '当前音轨：{tracks}': ['再生パート：{tracks}', 'Current tracks: {tracks}'],
};

export default function TrackLadder({
  activeTracks, ready = activeTracks.length > 0,
}: { activeTracks: readonly Track[]; ready?: boolean }) {
  const { t, language } = useI18n(messages);
  if (!ready) return <p className="track-ladder-note">{t('音轨准备中')}</p>;
  const tracks = activeTracks.map(track => t(TRACKS[track])).join(language === 'en' ? ', ' : '、');
  return <ol className="track-ladder" aria-label={t('当前音轨：{tracks}', { tracks })}>
    {activeTracks.map((track, index) => <li key={track} data-on aria-hidden="true">
      {index > 0 && '+ '}{t(TRACKS[track])}
    </li>)}
  </ol>;
}
