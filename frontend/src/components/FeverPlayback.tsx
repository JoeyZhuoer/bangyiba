import { Play, SkipForward } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ClipPlayer } from '../../../dist/audio.mjs';
import { useI18n, type Messages } from '../i18n';
import AudioSpectrum, { type AudioSpectrumState } from './AudioSpectrum';
import '../ui/fever.css';

export type FeverWindow = { startAt: number; endAt: number; duration: number };

const FEVER_FADES = { inSeconds: 0.15, outSeconds: 0.25, stopSeconds: 0.12 };
const PLAYBACK_RETRY_DELAY_MS = 1200;

const messages: Messages = {
  '原曲回放': ['原曲の再生', 'Song playback'],
  '播放原曲': ['原曲を再生', 'Play original'],
  '已确认跳过': ['スキップを確認済み', 'Skip confirmed'],
  '回放加载失败': ['再生を読み込めませんでした', 'Could not load highlight'],
  '{count}/{total} 人确认': ['{count}/{total} 人が確認', '{count}/{total} confirmed'],
};

export default function FeverPlayback({
  clock, url, player, autoPlay, onStart, onEnd, votes,
}: {
  clock: FeverWindow; url: string; player: ClipPlayer; autoPlay: boolean;
  onStart?: () => void; onEnd?: () => void;
  votes?: { count: number; total: number };
}) {
  const { t } = useI18n(messages);
  const [done, setDone] = useState(() => performance.now() >= clock.endAt);
  const [state, setState] = useState<AudioSpectrumState>('idle');
  const [failed, setFailed] = useState(false);
  const [needsPlay, setNeedsPlay] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(onStart);
  const ended = useRef(onEnd);
  const expired = useRef(false);
  started.current = onStart;
  ended.current = onEnd;

  useEffect(() => {
    const finish = () => {
      if (expired.current) return;
      expired.current = true;
      setDone(true);
      ended.current?.();
    };
    const remaining = clock.endAt - performance.now();
    if (remaining <= 0) { finish(); return; }
    const timer = window.setTimeout(finish, Math.ceil(remaining));
    return () => window.clearTimeout(timer);
  }, [clock.endAt]);

  useEffect(() => {
    if (done || (!autoPlay && !attempt)) return;
    let active = true;
    setState('loading');
    setFailed(false);
    setNeedsPlay(false);
    // Browsers can leave AudioContext.resume() pending until a direct gesture.
    const retryTimer = window.setTimeout(() => setNeedsPlay(true), PLAYBACK_RETRY_DELAY_MS);
    void player.play(url, clock.duration, () => {
      if (!active) return;
      window.clearTimeout(retryTimer);
      setNeedsPlay(false);
      started.current?.();
      setState('playing');
    }, () => {
      if (!active) return;
      window.clearTimeout(retryTimer);
      setNeedsPlay(false);
      setState('complete');
    }, { delay: () => (clock.startAt - performance.now()) / 1000, fades: FEVER_FADES }).catch(() => {
      if (!active) return;
      window.clearTimeout(retryTimer);
      setState('idle');
      setFailed(true);
    });
    return () => {
      active = false;
      window.clearTimeout(retryTimer);
      player.stop();
    };
  }, [attempt, autoPlay, clock.duration, clock.startAt, done, player, url]);

  function play() {
    // Resume inside the gesture even when the audio was blocked on reconnect.
    void player.unlock().catch(() => {});
    setAttempt(value => value + 1);
  }

  const showPlay = !done && ((!autoPlay && !attempt) || failed || needsPlay);
  return <section className="fever-playback" aria-label={t('原曲回放')}>
    {(votes || showPlay) && <div className="fever-actions">
      {votes && <span className="fever-votes" role="status">{t('{count}/{total} 人确认', { count: votes.count, total: votes.total })}</span>}
      {showPlay &&
        <button type="button" className="btn btn-secondary btn-sm" onClick={play}>
          <Play size={16} aria-hidden="true" />{t('播放原曲')}
        </button>}
      {failed && !done && <span className="fever-error" role="status">{t('回放加载失败')}</span>}
    </div>}
    <AudioSpectrum player={player} state={done ? 'complete' : state} />
  </section>;
}

export function FeverSkipDock({ onSkip, disabled, confirmed }: {
  onSkip: () => void; disabled?: boolean; confirmed?: boolean;
}) {
  const { t } = useI18n(messages);
  return <div className="dock-actions fever-dock">
    <button type="button" className="btn btn-lg btn-primary" onClick={onSkip}
      aria-label={confirmed ? t('已确认跳过') : undefined} disabled={disabled || confirmed}>
      <SkipForward size={18} aria-hidden="true" />{t('跳过')}
    </button>
  </div>;
}
