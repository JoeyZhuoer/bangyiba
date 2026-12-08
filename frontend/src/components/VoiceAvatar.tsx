import { bandColors } from '../BandArtwork';
import type { Entry } from '../types';

const portraits = import.meta.glob<string>('../assets/voice-actors/*.webp', {
  eager: true, import: 'default', query: '?url&no-inline',
});

export default function VoiceAvatar({ entry, size = 'md' }: { entry: Entry; size?: 'sm' | 'md' | 'lg' }) {
  const portrait = portraits[`../assets/voice-actors/${entry.id}.webp`];
  return <span className="avatar voice-avatar" data-size={size} style={bandColors(entry.band)} aria-hidden="true">
    {portrait
      ? <img src={portrait} alt="" loading="lazy" decoding="async" />
      : Array.from(entry.zh ?? entry.jp ?? '')[0]}
  </span>;
}
