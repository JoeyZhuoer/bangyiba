import { TRACKS } from './audio.mjs';

export const BAND_THEMES = {
  'poppin-party': { name: 'Poppin’Party', bright: '#ff82b1', shade: '#a42861' },
  afterglow: { name: 'Afterglow', bright: '#ff777c', shade: '#a82337' },
  'pastel-palettes': { name: 'Pastel＊Palettes', bright: '#a8efc8', shade: '#266753' },
  roselia: { name: 'Roselia', bright: '#bbb3ff', shade: '#514093' },
  'hello-happy-world': { name: 'Hello, Happy World!', bright: '#ffcb5e', shade: '#80520d' },
  morfonica: { name: 'Morfonica', bright: '#9bc9ff', shade: '#335d92' },
  'raise-a-suilen': { name: 'RAISE A SUILEN', bright: '#63e1d8', shade: '#126964' },
  mygo: { name: 'MyGO!!!!!', bright: '#94b8fb', shade: '#345a99' },
  'ave-mujica': { name: 'Ave Mujica', bright: '#f68ba4', shade: '#962c4b' },
  yumemita: { name: '梦限大MewType', bright: '#ffa9d0', shade: '#89366a' },
  millsage: { name: 'millsage', bright: '#d6c5ff', shade: '#625092' },
  'ikka-dumb-rock': { name: '一家 Dumb Rock!', bright: '#7de7ba', shade: '#216650' },
};

export const BAND_NAMES = Object.fromEntries(Object.entries(BAND_THEMES).map(([id, band]) => [id, band.name]));

export const INSTRUMENT_NAMES = {
  ...TRACKS, vocals: '主唱', keys: '键盘', dj: 'DJ', violin: '小提琴', manipulator: '音控',
};
