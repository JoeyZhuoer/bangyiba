import { Volume2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n, type Messages } from '../i18n';
import { sitePath } from '../sitePath';

type Outcome = 'success' | 'failure';
type VoiceLists = Partial<Record<Outcome, unknown>> & { successByBand?: Record<string, unknown> };

const voicePath = /^audio\/match-voices\/[a-f0-9]{64}\.(?:mp3|m4a|ogg|wav|webm)$/;
const messages: Messages = {
  '播放结算语音': ['結果ボイスを再生', 'Play result voice'],
};
let manifest: Promise<VoiceLists | null> | undefined;

function loadVoices() {
  manifest ??= fetch(sitePath('data/result-voices.json')).then(async response => {
    if (!response.ok) throw new Error('Result voices unavailable');
    const data: unknown = await response.json();
    return data && typeof data === 'object' ? data as VoiceLists : null;
  }).catch(() => {
    manifest = undefined;
    return null;
  });
  return manifest;
}

export function useResultVoice() {
  const [blocked, setBlocked] = useState(false);
  const clip = useRef<HTMLAudioElement | null>(null);
  const revision = useRef(0);
  const delay = useRef(0);
  const active = useRef(false);

  const clear = useCallback(() => {
    revision.current += 1;
    window.clearTimeout(delay.current);
    if (clip.current) {
      clip.current.pause();
      clip.current.removeAttribute('src');
      clip.current.load();
      clip.current = null;
    }
  }, []);
  const stop = useCallback(() => {
    clear();
    if (active.current) setBlocked(false);
  }, [clear]);

  useEffect(() => {
    active.current = true;
    void loadVoices();
    return () => {
      active.current = false;
      clear();
    };
  }, [clear]);

  const retry = useCallback(() => {
    const audio = clip.current;
    if (!audio) return;
    void audio.play().then(() => {
      if (clip.current === audio) setBlocked(false);
    }).catch(error => {
      if (clip.current === audio && error instanceof DOMException && error.name === 'NotAllowedError') setBlocked(true);
    });
  }, []);

  const play = useCallback((outcome: Outcome, options?: { band?: string | null; delayMs?: number }) => {
    if (!active.current) return;
    stop();
    const request = revision.current;
    const playClip = () => {
      void loadVoices().then(voices => {
        const entries = options?.band === undefined ? voices?.[outcome]
          : options.band && outcome === 'success' ? voices?.successByBand?.[options.band] : undefined;
        if (revision.current !== request || !Array.isArray(entries)) return;
        const paths = entries.filter(path => typeof path === 'string' && voicePath.test(path));
        if (!paths.length) return;
        const audio = new Audio(sitePath(paths[Math.floor(Math.random() * paths.length)]));
        audio.volume = 0.65;
        clip.current = audio;
        retry();
      });
    };
    if (options?.delayMs) delay.current = window.setTimeout(playClip, options.delayMs);
    else playClip();
  }, [retry, stop]);

  return { blocked, play, retry, stop };
}

export function ResultVoiceButton({ onPlay }: { onPlay: () => void }) {
  const { t } = useI18n(messages);
  const label = t('播放结算语音');
  return <button type="button" className="btn btn-secondary btn-sm btn-icon" aria-label={label} title={label} onClick={onPlay}>
    <Volume2 size={16} aria-hidden="true" />
  </button>;
}
