import { Moon, Sun } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { BAND_THEMES } from '../../dist/bands.mjs';
import { BandGlyph, type BandTheme } from './BandArtwork';
import blastCss from './styles/blast.css?inline';

const CLASSIC = { name: '经典 Blast', bright: '#d9ff3f', shade: '#566800' };
const OPTIONS = { blast: CLASSIC, ...BAND_THEMES };

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* The current page still updates. */ }
}

export function initialBandTheme(): BandTheme {
  const saved = read('bangyiba.band');
  return saved && Object.hasOwn(OPTIONS, saved) ? saved as BandTheme : 'blast';
}

export default function Appearance({ band, onBandChange }: { band: BandTheme; onBandChange: (band: BandTheme) => void }) {
  const picker = useRef<HTMLDialogElement>(null);
  const [tone, setTone] = useState(() => read('bangyiba.theme') === 'light' ? 'light' : 'dark');
  const active = OPTIONS[band];

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = tone === 'dark' ? 'blast' : 'light';
    root.dataset.band = band;
    root.style.setProperty('--band-bright', active.bright);
    root.style.setProperty('--band-shade', active.shade);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = band === 'blast' ? (tone === 'dark' ? '#160a13' : '#f3f0ea') : active.shade;
  }, [tone, band, active]);

  function chooseTone(value: 'dark' | 'light') {
    setTone(value);
    store('bangyiba.theme', value);
  }

  function chooseBand(value: BandTheme) {
    onBandChange(value);
    store('bangyiba.band', value);
  }

  return <>
    {tone === 'dark' && <style>{blastCss}</style>}
    <button type="button" className="btn btn-ghost btn-sm theme-toggle"
      aria-label={'主题设置，当前' + active.name} onClick={() => picker.current?.showModal()}>
      {band !== 'blast' ? <BandGlyph band={band} /> :
        tone === 'dark' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
      <span className="btn-text">主题</span>
    </button>
    <dialog ref={picker} className="bang-dialog" aria-labelledby="band-theme-heading">
      <header>
        <h2 id="band-theme-heading">主题</h2>
        <form method="dialog"><button className="btn btn-ghost btn-sm">关闭</button></form>
      </header>
      <div className="bang-tone-controls" role="group" aria-label="明暗">
        <button className="btn btn-ghost btn-sm" type="button" aria-pressed={tone === 'dark'} onClick={() => chooseTone('dark')}>深色</button>
        <button className="btn btn-ghost btn-sm" type="button" aria-pressed={tone === 'light'} onClick={() => chooseTone('light')}>浅色</button>
      </div>
      <div className="band-theme-grid" role="group" aria-label="乐队主题">
        {Object.entries(OPTIONS).map(([id, theme]) => (
          <button type="button" className="band-theme-option" key={id} data-band-choice={id}
            aria-pressed={id === band} onClick={() => chooseBand(id as BandTheme)}>
            {id === 'blast' ?
              <span className="band-theme-swatch" aria-hidden="true"
                style={{ background: 'linear-gradient(120deg, ' + theme.bright + ' 0 49%, ' + theme.shade + ' 50%)' }} /> :
              <BandGlyph band={id as BandTheme} />}
            {theme.name}
          </button>
        ))}
      </div>
    </dialog>
  </>;
}
