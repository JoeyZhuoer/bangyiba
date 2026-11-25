import { CLIP_LENGTHS, characterComparison, createRound, normalizeSearch, revealRound, searchEntries, submitGuess } from './game.mjs';
import { ClipPlayer, publishedTrackPath, TRACKS } from './audio.mjs';

const BAND_NAMES = {
  'poppin-party': "Poppin’Party", afterglow: 'Afterglow', 'pastel-palettes': 'Pastel＊Palettes',
  roselia: 'Roselia', 'hello-happy-world': 'Hello, Happy World!', morfonica: 'Morfonica',
  'raise-a-suilen': 'RAISE A SUILEN', mygo: 'MyGO!!!!!', 'ave-mujica': 'Ave Mujica',
  demo: '原创练习',
};
const INSTRUMENTS = { ...TRACKS, vocals: '主唱', keys: '键盘', dj: 'DJ', violin: '小提琴' };
const LIMIT = { character: 6, song: CLIP_LENGTHS.length };
const RESULT_NAMES = { won: '猜对了！', lost: '机会用完了', revealed: '答案揭晓' };
const STORAGE_KEY = 'bangyiba.rounds.v1';
const THEME_KEY = 'bangyiba.theme';
const HINT_MARKS = { match: '✓', close: '◐', miss: '−', earlier: '↓', later: '↑' };
const HINT_LABELS = { match: '相同', close: '接近', miss: '不同', earlier: '答案月份更早', later: '答案月份更晚' };
const el = id => document.getElementById(id);
const form = el('guess-form');
const input = el('guess-input');
const suggestions = el('suggestions');
const player = new ClipPlayer();
const wave = el('waveform');
const bars = Array.from({ length: 52 }, () => document.createElement('i'));
wave.append(...bars);

let mode = location.hash === '#song' ? 'song' : 'character';
let characters;
let songs;
let published;
let hasCatalog;
let state;
let matches = [];
let activeMatch = -1;
let audioRequest = 0;
let frame = 0;
let playing = false;

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const light = theme === 'light';
  const label = light ? '切换深色主题' : '切换浅色主题';
  el('theme-label').textContent = label;
  el('theme-toggle').title = label;
  document.querySelector('meta[name="theme-color"]').content = light ? '#f3efe9' : '#180f1c';
}

applyTheme(document.documentElement.dataset.theme);
el('theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch { /* Storage may be disabled. */ }
});

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load ${path}`);
  return response.json();
}

function readSavedState() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* Storage may be disabled. */ }
}

function nameOf(entry) {
  return entry.zh ?? entry.title;
}

function entryList(view = mode) {
  return view === 'character' ? characters : songs[state.pool];
}

function findEntry(id, view = mode) {
  return entryList(view).find(entry => entry.id === id);
}

function roundIsValid(round, view) {
  if (!round || !findEntry(round.answerId, view) || !Array.isArray(round.guesses)) return false;
  if (![...Object.keys(RESULT_NAMES), 'playing'].includes(round.status)) return false;
  if (round.guesses.length > LIMIT[view] || new Set(round.guesses).size !== round.guesses.length) return false;
  if (round.guesses.some(id => !findEntry(id, view))) return false;
  if (round.status === 'playing' && round.guesses.length === LIMIT[view]) return false;
  return view !== 'song' || Boolean(songPath(round.answerId, round.track));
}

function songPath(songId, track) {
  if (!Object.hasOwn(TRACKS, track)) return null;
  if (state.pool === 'catalog') return publishedTrackPath(published, songId, track);
  return songs.demo.find(song => song.id === songId)?.tracks[track] ?? null;
}

function playableTracks(songId) {
  return Object.keys(TRACKS).filter(track => songPath(songId, track));
}

function startRound(view, previousId = state[view]?.answerId) {
  let list = entryList(view);
  if (view === 'song') {
    list = list.filter(song => state.track === 'random' ? playableTracks(song.id).length : songPath(song.id, state.track));
  }
  const round = createRound(list, previousId);
  if (view === 'song' && round) {
    const tracks = playableTracks(round.answerId);
    round.track = state.track === 'random' ? tracks[Math.floor(Math.random() * tracks.length)] : state.track;
  }
  state[view] = round;
  saveState();
}

function message(text = '') {
  el('message').textContent = text;
  el('message').hidden = !text;
  el('input-dock').hidden = form.hidden && !text;
}

function clearSearch() {
  input.value = '';
  closeSuggestions();
  message();
}

function closeSuggestions() {
  matches = [];
  activeMatch = -1;
  suggestions.replaceChildren();
  suggestions.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}

function updateSuggestions() {
  closeSuggestions();
  if (state[mode]?.status !== 'playing') return;
  const used = state[mode].guesses;
  const demoChoices = mode === 'song' && state.pool === 'demo' && !input.value.trim();
  const options = demoChoices ? entryList() : searchEntries(entryList(), input.value);
  matches = options.filter(entry => !used.includes(entry.id)).slice(0, 7);
  if (!matches.length) return;
  suggestions.append(...matches.map((entry, index) => {
    const option = document.createElement('li');
    option.id = `guess-option-${index}`;
    option.dataset.guess = entry.id;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', 'false');
    option.textContent = nameOf(entry);
    return option;
  }));
  suggestions.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

function setActiveMatch(index) {
  activeMatch = (index + matches.length) % matches.length;
  Array.from(suggestions.children).forEach((option, i) => option.setAttribute('aria-selected', String(i === activeMatch)));
  const option = suggestions.children[activeMatch];
  input.setAttribute('aria-activedescendant', option.id);
  option.scrollIntoView({ block: 'nearest' });
}

function stopAudio(resetWave = true) {
  audioRequest += 1;
  player.stop();
  cancelAnimationFrame(frame);
  setPlaying(false);
  if (resetWave) setProgress(0);
}

function setPlaying(value) {
  playing = value;
  el('play').classList.toggle('playing', value);
  el('play').setAttribute('aria-label', value ? '停止片段' : '播放片段');
  wave.classList.toggle('playing', value);
}

function setProgress(progress) {
  wave.style.setProperty('--progress', progress);
  bars.forEach((bar, index) => bar.classList.toggle('heard', index / bars.length < progress));
}

function setWaveform(heights) {
  bars.forEach((bar, index) => bar.style.setProperty('--height', `${heights[index] ?? 15}%`));
}

function unlockedLength(round) {
  return round.status === 'playing' ? CLIP_LENGTHS[round.guesses.length] : CLIP_LENGTHS.at(-1);
}

async function playClip() {
  if (playing) {
    stopAudio();
    return;
  }
  const round = state.song;
  const path = round && songPath(round.answerId, round.track);
  if (!path) return;
  const request = ++audioRequest;
  setPlaying(true);
  setProgress(0);
  message();
  try {
    await player.play(path, unlockedLength(round), (duration, heights) => {
      setWaveform(heights);
      el('clip-length').textContent = `${Number(duration.toFixed(1))} 秒`;
      const started = performance.now();
      const tick = now => {
        if (request !== audioRequest) return;
        const progress = Math.min(1, (now - started) / (duration * 1000));
        setProgress(progress);
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, () => {
      cancelAnimationFrame(frame);
      setProgress(1);
      setPlaying(false);
    });
  } catch {
    if (request !== audioRequest) return;
    setPlaying(false);
    message('片段加载失败，请重试。');
  }
}

function renderAttempts(round) {
  el('status-bar').hidden = !round;
  if (!round) return;
  const remaining = LIMIT[mode] - round.guesses.length;
  const blocks = Array.from({ length: LIMIT[mode] }, (_, index) => {
    const block = document.createElement('i');
    if (index < round.guesses.length) block.className = 'used';
    return block;
  });
  el('attempt-meter').replaceChildren(...blocks);
  el('attempt-label').textContent = round.status === 'playing' ? `剩余 ${remaining} 次` : `已猜 ${round.guesses.length} 次`;
}

function renderSongStage(round) {
  el('pool-controls').hidden = !hasCatalog;
  for (const button of document.querySelectorAll('[data-pool]')) {
    button.setAttribute('aria-pressed', String(button.dataset.pool === state.pool));
  }
  for (const button of document.querySelectorAll('[data-track]')) {
    button.setAttribute('aria-pressed', String(button.dataset.track === state.track));
    button.disabled = button.dataset.track !== 'random' && !entryList('song').some(song => songPath(song.id, button.dataset.track));
  }
  el('play').disabled = !round;
  el('clip-length').textContent = round ? `${unlockedLength(round)} 秒` : '';
  el('track-label').textContent = round ? TRACKS[round.track] : '暂无可播放的音轨';
  const note = el('song-source-note');
  note.hidden = state.pool !== 'demo';
  note.textContent = hasCatalog ? '原创练习曲' : '原创练习曲 · 邦多利音轨准备中';
  const previewWave = bars.map((_, i) => 13 + Math.round(73 * Math.abs(Math.sin(i * 0.62) * Math.cos(i * 0.17))));
  setWaveform(previewWave);
}

function instrumentText(entry) {
  return entry.instruments.map(role => INSTRUMENTS[role]).join('、');
}

function birthdayText(entry) {
  const [month, day] = entry.birthday.split('-').map(Number);
  return `${month} 月 ${day} 日`;
}

function cell(value, status, annotate = true) {
  const td = document.createElement('td');
  const text = document.createElement('span');
  text.textContent = value;
  td.append(text);
  if (status) {
    td.classList.add(status);
    if (annotate) {
      const mark = document.createElement('span');
      mark.className = 'cell-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = HINT_MARKS[status];
      const label = document.createElement('span');
      label.className = 'visually-hidden';
      label.textContent = `，${HINT_LABELS[status]}`;
      td.title = HINT_LABELS[status];
      td.append(mark, label);
    }
  }
  return td;
}

function renderHistory(round) {
  const history = el('history');
  history.replaceChildren();
  history.hidden = !round?.guesses.length;
  if (history.hidden) return;

  const table = document.createElement('table');
  table.className = 'history-table';
  table.setAttribute('aria-label', '猜测记录');
  const labels = mode === 'character' ? ['猜测', '乐队', '担当', '生日'] : ['猜测', '结果'];
  const head = table.createTHead().insertRow();
  labels.forEach(label => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    head.append(th);
  });
  const body = table.createTBody();
  const answer = findEntry(round.answerId);
  for (const id of [...round.guesses].reverse()) {
    const guess = findEntry(id);
    const row = body.insertRow();
    row.append(cell(nameOf(guess)));
    if (mode === 'character') {
      const result = characterComparison(guess, answer);
      row.append(cell(BAND_NAMES[guess.band], result.band), cell(instrumentText(guess), result.instrument), cell(birthdayText(guess), result.birthday));
    } else {
      const correct = id === round.answerId;
      row.append(cell(correct ? '猜对了' : '猜错了', correct ? 'match' : 'miss', false));
    }
  }
  history.append(table);
}

function render() {
  const round = state[mode];
  const active = round?.status === 'playing';
  const finished = Boolean(round && !active);
  el('mode-title').textContent = mode === 'character' ? '猜角色' : '分轨猜曲';
  el('character-stage').hidden = mode !== 'character' || !active || round.guesses.length > 0;
  el('song-stage').hidden = mode !== 'song';
  for (const link of document.querySelectorAll('[data-mode]')) {
    if (link.dataset.mode === mode) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  renderAttempts(round);
  if (mode === 'song') renderSongStage(round);

  form.hidden = !active;
  el('input-dock').hidden = !active && el('message').hidden;
  input.placeholder = mode === 'character' ? '输入角色名或别名' : state.pool === 'demo' ? '选择或输入曲名' : '输入曲名';
  el('guess-label').textContent = input.placeholder;
  el('reveal').hidden = !active;
  el('result').hidden = !finished;
  if (finished) {
    const answer = findEntry(round.answerId);
    el('result-status').textContent = RESULT_NAMES[round.status];
    el('answer-name').textContent = nameOf(answer);
    el('answer-details').textContent = mode === 'character'
      ? [BAND_NAMES[answer.band], instrumentText(answer), birthdayText(answer)].join(' · ')
      : BAND_NAMES[answer.band];
  }
  renderHistory(round);
}

function makeGuess(id) {
  const round = state[mode];
  if (!findEntry(id)) return;
  const next = submitGuess(round, id, LIMIT[mode]);
  if (next === round) {
    message('这项已经猜过了。');
    return;
  }
  if (mode === 'song') stopAudio();
  state[mode] = next;
  saveState();
  clearSearch();
  render();
  if (next.status === 'playing') {
    input.focus({ preventScroll: true });
    if (mode === 'song') message(`已解锁 ${unlockedLength(next)} 秒片段。`);
  } else {
    el('next-round').focus();
  }
}

function bindEvents() {
  window.addEventListener('hashchange', () => {
    stopAudio();
    mode = location.hash === '#song' ? 'song' : 'character';
    clearSearch();
    render();
  });
  input.addEventListener('input', event => {
    if (event.isComposing) return;
    message();
    updateSuggestions();
  });
  input.addEventListener('compositionend', updateSuggestions);
  input.addEventListener('focus', updateSuggestions);
  input.addEventListener('blur', closeSuggestions);
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      closeSuggestions();
    } else if (matches.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      setActiveMatch(event.key === 'ArrowDown' ? activeMatch + 1 : activeMatch < 0 ? matches.length - 1 : activeMatch - 1);
    } else if (event.key === 'Enter' && activeMatch >= 0) {
      event.preventDefault();
      makeGuess(matches[activeMatch].id);
    }
  });
  suggestions.addEventListener('mousedown', event => event.preventDefault());
  suggestions.addEventListener('click', event => {
    const option = event.target.closest('[data-guess]');
    if (option) makeGuess(option.dataset.guess);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const query = normalizeSearch(input.value);
    if (!query) {
      input.focus();
      if (mode !== 'song' || state.pool !== 'demo') message('先输入名字。');
      return;
    }
    const results = searchEntries(entryList(), input.value);
    const exact = results.filter(entry => [entry.zh, entry.jp, entry.title, ...entry.aliases].some(text => normalizeSearch(text) === query));
    const options = exact.length ? exact : results;
    if (options.length === 1) makeGuess(options[0].id);
    else message(options.length > 1 ? '请选择一项。' : '题库里没有这个名字。');
  });
  el('play').addEventListener('click', playClip);
  el('reveal').addEventListener('click', () => {
    stopAudio();
    state[mode] = revealRound(state[mode]);
    saveState();
    clearSearch();
    render();
    el('next-round').focus();
  });
  el('next-round').addEventListener('click', () => {
    stopAudio();
    startRound(mode);
    clearSearch();
    render();
    (mode === 'song' ? el('play') : input).focus();
  });
  for (const button of document.querySelectorAll('[data-track]')) {
    button.addEventListener('click', () => {
      if (state.track === button.dataset.track) return;
      stopAudio();
      state.track = button.dataset.track;
      startRound('song');
      clearSearch();
      render();
    });
  }
  for (const button of document.querySelectorAll('[data-pool]')) {
    button.addEventListener('click', () => {
      if (state.pool === button.dataset.pool) return;
      stopAudio();
      state.pool = button.dataset.pool;
      if (state.track !== 'random' && !entryList('song').some(song => songPath(song.id, state.track))) state.track = 'random';
      startRound('song');
      clearSearch();
      render();
    });
  }
}

async function initialize() {
  [characters, songs, published] = await Promise.all([
    loadJson('./data/characters.json'), loadJson('./data/songs.json'), loadJson('./data/published-tracks.json'),
  ]);
  hasCatalog = songs.catalog.some(song => Object.keys(TRACKS).some(track => publishedTrackPath(published, song.id, track)));
  const saved = readSavedState();
  state = {
    character: saved.character,
    song: saved.song,
    track: Object.hasOwn(TRACKS, saved.track) ? saved.track : 'random',
    pool: hasCatalog && saved.pool !== 'demo' ? 'catalog' : 'demo',
  };
  if (state.track !== 'random' && !entryList('song').some(song => songPath(song.id, state.track))) state.track = 'random';
  if (!roundIsValid(state.character, 'character')) startRound('character');
  if (!roundIsValid(state.song, 'song')) startRound('song');
  bindEvents();
  render();
}

initialize().catch(error => {
  console.error(error);
  el('load-error').textContent = '题库加载失败，请刷新页面重试。';
  el('load-error').hidden = false;
}).finally(() => el('workspace').setAttribute('aria-busy', 'false'));
