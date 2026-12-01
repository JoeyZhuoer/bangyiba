import { Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n, type Messages } from '../i18n';
import { sitePath } from '../sitePath';

const LAST_VOICE = 'bangyiba.match-voice.v1';
const VOICE_PATH = /^audio\/match-voices\/[a-z\d_-][a-z\d_.-]*\.(?:mp3|m4a|ogg|wav|webm)$/i;
const MIN_INTRO_MS = 1_500;
const messages: Messages = {
  '播放角色语音': ['キャラクターボイスを再生', 'Play character voice'],
};
let latestMatch: string | undefined;

function rememberMatch(matchKey: string) {
  if (latestMatch === matchKey) return false;
  try {
    if (sessionStorage.getItem(LAST_VOICE) === matchKey) return false;
    sessionStorage.setItem(LAST_VOICE, matchKey);
  } catch { /* Keep this tab's last intro in memory when storage is unavailable. */ }
  latestMatch = matchKey;
  return true;
}

function selection(matchKey: string, size: number) {
  // The randomly generated room and its countdown select the same line on every client.
  let hash = 2166136261;
  for (let index = 0; index < matchKey.length; index += 1) {
    hash = Math.imul(hash ^ matchKey.charCodeAt(index), 16777619);
  }
  return (hash >>> 0) % size;
}

export default function MatchVoice({ matchKey, deadline }: { matchKey: string; deadline: number }) {
  const { t } = useI18n(messages);
  const [blocked, setBlocked] = useState(false);
  const playCurrent = useRef<(() => void) | null>(null);

  useEffect(() => {
    const request = new AbortController();
    const timeLeft = () => deadline - performance.now();
    let clip: HTMLAudioElement | undefined;
    let cutoff: number | undefined;

    function stop() {
      window.clearTimeout(cutoff);
      if (!clip) return;
      clip.pause();
      clip.removeAttribute('src');
      clip.load();
      clip = undefined;
    }

    async function play() {
      if (!clip || request.signal.aborted) return;
      if (timeLeft() <= MIN_INTRO_MS) {
        setBlocked(false);
        stop();
        return;
      }
      try {
        await clip.play();
        if (request.signal.aborted) return;
        setBlocked(false);
        window.clearTimeout(cutoff);
        cutoff = window.setTimeout(stop, Math.max(0, timeLeft() - 150));
      } catch (error) {
        if (!request.signal.aborted && error instanceof DOMException && error.name === 'NotAllowedError') {
          setBlocked(true);
        }
      }
    }

    async function load() {
      if (timeLeft() <= MIN_INTRO_MS) return;
      const response = await fetch(sitePath('data/match-voices.json'), { signal: request.signal });
      if (!response.ok) return;
      const manifest: unknown = await response.json();
      if (!Array.isArray(manifest)) return;
      const paths = [...new Set(manifest.filter(path => typeof path === 'string' && VOICE_PATH.test(path)))];
      if (!paths.length || request.signal.aborted || timeLeft() <= MIN_INTRO_MS || !rememberMatch(matchKey)) return;
      clip = new Audio(sitePath(paths[selection(matchKey, paths.length)]));
      clip.volume = 0.65;
      playCurrent.current = () => void play();
      await play();
    }

    void load().catch(() => { /* An unavailable cue must not delay entry into the match. */ });
    return () => {
      request.abort();
      playCurrent.current = null;
      stop();
    };
  }, [deadline, matchKey]);

  if (!blocked) return null;
  const label = t('播放角色语音');
  return <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={label} title={label}
    onClick={() => playCurrent.current?.()}><Volume2 size={16} aria-hidden="true" /></button>;
}
