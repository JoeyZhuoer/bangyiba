import { BAND_THEMES } from './bands.mjs';

const THEME_KEY = 'bangyiba.theme';
const BAND_KEY = 'bangyiba.band';
const DEFAULT = { name: '经典 Blast', bright: '#d9f866', shade: '#4a5b26' };

function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writePreference(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Theme still applies in this tab. */ }
}

export function mountAppearance() {
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const picker = document.getElementById('theme-picker');
  const dialog = document.getElementById('theme-dialog');
  const list = document.getElementById('band-themes');
  const tones = [...dialog.querySelectorAll('[data-tone]')];
  const options = { blast: DEFAULT, ...BAND_THEMES };
  const storedBand = readPreference(BAND_KEY);
  let band = Object.hasOwn(options, storedBand) ? storedBand : 'blast';
  let tone = root.dataset.theme === 'light' ? 'light' : 'dark';
  const buttons = [];

  for (const [id, theme] of Object.entries(options)) {
    const button = document.createElement('button');
    const swatch = document.createElement('span');
    button.className = 'band-theme-option';
    button.type = 'button';
    button.dataset.bandChoice = id;
    swatch.className = 'band-theme-swatch';
    swatch.style.setProperty('--swatch-bright', theme.bright);
    swatch.style.setProperty('--swatch-shade', theme.shade);
    swatch.setAttribute('aria-hidden', 'true');
    button.append(swatch, theme.name);
    button.addEventListener('click', () => {
      band = id;
      writePreference(BAND_KEY, id);
      apply();
    });
    buttons.push(button);
  }
  list.replaceChildren(...buttons);

  function apply() {
    const theme = options[band];
    root.dataset.theme = tone;
    root.dataset.band = band;
    root.style.setProperty('--band-bright', theme.bright);
    root.style.setProperty('--band-shade', theme.shade);
    const background = getComputedStyle(root).getPropertyValue('--page').trim();
    meta.content = background.startsWith('#') ? background : tone === 'light' ? '#f3efe9' : '#180f1c';
    picker.setAttribute('aria-label', '主题设置，当前' + theme.name);
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.bandChoice === band));
    for (const button of tones) button.setAttribute('aria-pressed', String(button.dataset.tone === tone));
  }

  for (const button of tones) {
    button.addEventListener('click', () => {
      tone = button.dataset.tone;
      writePreference(THEME_KEY, tone);
      apply();
    });
  }

  picker.addEventListener('click', () => dialog.showModal());
  apply();
}
