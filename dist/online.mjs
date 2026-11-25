import { normalizeSearch, searchEntries } from './game.mjs';
import { ClipPlayer, publishedTrackPath, TRACKS } from './audio.mjs';
import { BAND_NAMES, INSTRUMENT_NAMES } from './bands.mjs';

const STORAGE_KEY = 'bangyiba.online.v1';
const MODES = { character: '猜角色', song: '分轨猜曲' };
const MARKS = {
  match: ['✓', '相同'], close: ['◐', '接近'], miss: ['−', '不同'],
  earlier: ['↓', '答案月份更早'], later: ['↑', '答案月份更晚'],
};
const CODE_PATTERN = /^[2-9A-HJ-NP-Z]{6}$/;
const ERRORS = {
  active_room: '你已在另一个房间。',
  invalid_guess: '这项猜测不在题库里。',
  invalid_room_code: '请输入正确的 6 位房间码。',
  no_song_tracks: '音轨准备中。',
  not_host: '由房主开始对局。',
  not_in_room: '你已离开这个房间。',
  room_full: '房间已满或对局已经开始。',
  room_not_found: '找不到这个房间，可能已经关闭。',
  room_waiting: '对局尚未开始。',
  unauthorized: '联机身份已失效，请刷新后重试。',
  waiting_for_player: '等对手加入后即可开始。',
};

function readSession() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}; } catch { return {}; }
}

function createToken() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function formatTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function entryLabel(entry) {
  return entry?.zh ?? entry?.title ?? '—';
}

function comparisonCell(text, state) {
  const cell = document.createElement('td');
  cell.textContent = text;
  if (!Object.hasOwn(MARKS, state)) return cell;
  const [symbol, label] = MARKS[state];
  cell.classList.add(state);
  const mark = document.createElement('span');
  mark.className = 'cell-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = symbol;
  const description = document.createElement('span');
  description.className = 'visually-hidden';
  description.textContent = `，${label}`;
  cell.append(mark, description);
  return cell;
}

export function mountOnline({ root, characters, songs, published }) {
  root.classList.add('online-view');
  root.innerHTML = `
    <header class="game-header">
      <h1>联机对战</h1>
      <button data-online="leave" class="text-button online-leave" type="button" hidden>离开房间</button>
    </header>
    <p data-online="notice" class="notice online-notice" role="status" hidden></p>
    <p data-online="announcement" class="visually-hidden" role="status"></p>
    <div data-online="lobby" class="online-lobby">
      <section class="stage online-panel" aria-label="创建对局">
        <fieldset data-online="settings" class="online-settings">
          <legend class="visually-hidden">对局设置</legend>
          <div class="online-option-row" role="group" aria-label="玩法">
            <label class="online-option"><input type="radio" name="online-mode" value="character" checked><span>猜角色</span></label>
            <label class="online-option"><input type="radio" name="online-mode" value="song"><span>分轨猜曲</span></label>
            <span data-online="track-state" class="online-secondary" hidden>音轨准备中</span>
          </div>
          <div class="online-option-row" role="group" aria-label="赛制">
            <label class="online-option"><input type="radio" name="online-series" value="1"><span>BO1</span></label>
            <label class="online-option"><input type="radio" name="online-series" value="3" checked><span>BO3</span></label>
            <label class="online-option"><input type="radio" name="online-series" value="5"><span>BO5</span></label>
            <label class="online-option"><input type="radio" name="online-series" value="7"><span>BO7</span></label>
          </div>
          <div data-online="track-options" class="online-option-row" role="group" aria-label="音轨" hidden>
            <label class="online-option"><input type="radio" name="online-track" value="random" checked><span>随机</span></label>
            <label class="online-option"><input type="radio" name="online-track" value="guitar"><span>吉他</span></label>
            <label class="online-option"><input type="radio" name="online-track" value="bass"><span>贝斯</span></label>
            <label class="online-option"><input type="radio" name="online-track" value="drums"><span>鼓</span></label>
          </div>
        </fieldset>
        <div data-online="lobby-actions" class="online-actions">
          <button data-online="create" class="primary" type="button">创建房间</button>
          <button data-online="queue" class="text-button" type="button">随机匹配</button>
        </div>
        <div data-online="queue-state" class="online-queue" hidden>
          <span class="online-queue-status" role="status"><i aria-hidden="true"></i>正在匹配对手…</span>
          <time data-online="queue-time" aria-label="已等待" class="online-queue-time">0:00</time>
          <button data-online="cancel" class="text-button" type="button">取消匹配</button>
        </div>
      </section>
      <form data-online="join-form" class="stage online-panel online-join">
        <label class="visually-hidden" for="online-code">房间码</label>
        <input id="online-code" data-online="code-input" type="text" placeholder="6 位房间码" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false">
        <button data-online="join" class="text-button" type="submit">加入房间</button>
      </form>
    </div>

    <div data-online="room" class="online-room" hidden>
      <section data-online="waiting" class="stage online-panel online-waiting" hidden>
        <div>
          <p data-online="room-settings" class="online-secondary"></p>
          <p data-online="room-code" class="online-room-code" aria-label="房间码" tabindex="-1"></p>
        </div>
        <div class="online-actions">
          <button data-online="copy-code" class="text-button" type="button">复制房间码</button>
          <button data-online="copy-link" class="text-button" type="button">复制邀请链接</button>
        </div>
        <div class="online-seats" aria-label="房间成员">
          <div class="online-seat" data-occupied="true"><strong>你</strong><span data-online="self-seat"></span></div>
          <div class="online-seat" data-online="opponent-seat" data-occupied="false"><strong data-online="opponent-seat-label">等待对手</strong><span data-online="opponent-seat-role"></span></div>
        </div>
        <p data-online="room-state" class="visually-hidden" role="status"></p>
        <button data-online="start" class="primary" type="button" hidden>开始对局</button>
      </section>
      <section data-online="match" class="online-match" hidden>
        <div class="stage online-score" aria-label="比分">
          <div><span>你</span><strong data-online="self-score">0</strong><span data-online="self-ready" class="online-ready-status" hidden></span></div>
          <div class="online-round"><span data-online="series"></span><span data-online="round-label" tabindex="-1"></span></div>
          <div><span>对手</span><strong data-online="opponent-score">0</strong><span data-online="opponent-ready" class="online-ready-status" hidden></span></div>
        </div>
        <div data-online="progress" class="status-bar online-progress" hidden>
          <span data-online="attempts"></span>
          <span data-online="seconds" class="online-clock" role="timer" aria-label="剩余时间"></span>
          <span data-online="opponent-attempts"></span>
        </div>
        <section data-online="audio" class="stage online-panel online-audio" aria-label="听歌题目" hidden>
          <button data-online="play" class="play-button" type="button" aria-label="播放片段"><span aria-hidden="true"></span></button>
          <div>
            <div data-online="waveform" class="waveform" aria-hidden="true"></div>
            <div class="player-caption"><span data-online="real-track"></span><span data-online="clip-length"></span></div>
          </div>
        </section>
        <section data-online="result" class="stage online-panel online-result" hidden>
          <div>
            <p data-online="outcome" class="result-status" tabindex="-1"></p>
            <h2 data-online="answer"></h2>
            <p data-online="next-status" class="online-secondary"></p>
          </div>
          <button data-online="ready" class="primary" type="button" hidden>准备下一局</button>
        </section>
        <div data-online="history" class="history" hidden></div>
        <ol data-online="series-results" class="online-series-results" aria-label="各局结果" hidden></ol>
        <form data-online="guess-form" class="guess-form online-guess-form" autocomplete="off" hidden>
          <div class="search-field">
            <label class="visually-hidden" for="online-guess">输入猜测</label>
            <input id="online-guess" data-online="guess-input" maxlength="100" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-haspopup="listbox" aria-controls="online-suggestions">
            <ul id="online-suggestions" data-online="suggestions" class="suggestions" role="listbox" hidden></ul>
          </div>
          <button data-online="submit" class="primary" type="submit">猜一下</button>
        </form>
      </section>
    </div>`;

  const find = name => root.querySelector(`[data-online="${name}"]`);
  const saved = readSession();
  const token = saved.token || createToken();
  const headers = { Authorization: `Bearer ${token}` };
  const player = new ClipPlayer(url => fetch(url, { headers, cache: 'no-store' }));
  const entries = { character: characters, song: songs.catalog };
  const indexed = { character: new Map(), song: new Map() };
  for (const mode of Object.keys(entries)) {
    for (const entry of entries[mode]) indexed[mode].set(entry.id, entry);
  }
  const tracks = Object.keys(TRACKS).filter(track => songs.catalog.some(song => publishedTrackPath(published, song.id, track)));
  root.querySelector('[name="online-mode"][value="song"]').disabled = tracks.length === 0;
  find('track-state').hidden = tracks.length > 0;
  for (const track of Object.keys(TRACKS)) {
    root.querySelector(`[name="online-track"][value="${track}"]`).disabled = !tracks.includes(track);
  }

  const waveform = find('waveform');
  const bars = Array.from({ length: 44 }, () => document.createElement('i'));
  waveform.append(...bars);
  const input = find('guess-input');
  const suggestions = find('suggestions');
  let active = false;
  let room;
  let sessionCode = CODE_PATTERN.test(saved.code) ? saved.code : '';
  let queued = saved.queue?.mode === 'song' && !tracks.length ? null : saved.queue ?? null;
  let queueStarted = queued && Number.isFinite(saved.queueStarted) ? saved.queueStarted : Date.now();
  let busy = false;
  let actionHadFocus = false;
  let timeout;
  let clock;
  let polling;
  let epoch = 0;
  let lastHistory;
  let lastSeries;
  let clockAnchor;
  let playing = false;
  let audioEpoch = 0;
  let frame;
  let options = [];
  let selected = -1;
  let pollFailure = false;

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({
      token, code: sessionCode, queue: queued, queueStarted: queued ? queueStarted : null,
    })); } catch { /* Storage may be disabled. */ }
  }
  save();

  function text(target, value) {
    const node = find(target);
    if (node.textContent !== value) node.textContent = value;
  }

  function message(value = '') {
    text('notice', value);
    find('notice').hidden = !value;
  }

  function serverTime() {
    return clockAnchor ? clockAnchor.value + performance.now() - clockAnchor.receivedAt : Date.now();
  }

  function selection() {
    const selectedValue = name => root.querySelector(`[name="online-${name}"]:checked`).value;
    const mode = selectedValue('mode');
    return { mode, bestOf: Number(selectedValue('series')), track: mode === 'song' ? selectedValue('track') : 'random' };
  }

  function restoreSelection(settings) {
    for (const [name, value] of [['mode', settings.mode], ['series', settings.bestOf], ['track', settings.track]]) {
      const radio = Array.from(root.querySelectorAll(`[name="online-${name}"]`))
        .find(option => option.value === String(value));
      if (radio && !radio.disabled) radio.checked = true;
    }
  }

  function renderLobby() {
    find('lobby').hidden = Boolean(room);
    find('room').hidden = !room;
    find('leave').hidden = !room;
    if (room) return;
    const locked = busy || Boolean(queued) || Boolean(sessionCode);
    find('settings').disabled = locked;
    find('lobby-actions').hidden = Boolean(queued);
    find('create').disabled = locked;
    find('queue').disabled = locked;
    find('queue-state').hidden = !queued;
    find('cancel').disabled = busy;
    find('code-input').disabled = locked;
    find('join').disabled = locked;
    find('track-options').hidden = selection().mode !== 'song';
    renderClock();
  }

  function stopAudio() {
    audioEpoch += 1;
    playing = false;
    player.stop();
    cancelAnimationFrame(frame);
    find('play').classList.remove('playing', 'loading');
    find('play').setAttribute('aria-label', '播放片段');
    waveform.classList.remove('playing');
    waveform.style.setProperty('--progress', 0);
    for (const bar of bars) bar.classList.remove('heard');
  }

  function drawWave(heights = []) {
    bars.forEach((bar, index) => bar.style.setProperty('--height',
      `${heights[Math.floor(index * heights.length / bars.length)] ?? (15 + 70 * Math.abs(Math.sin(index * .68) * Math.cos(index * .21)))}%`));
  }

  async function playAudio() {
    if (playing) {
      stopAudio();
      return;
    }
    const round = room?.round;
    if (room?.status !== 'playing' || !round?.clipLength) return;
    message();
    const query = new URLSearchParams({ code: room.code, round: round.number, seconds: round.clipLength });
    const revision = ++audioEpoch;
    playing = true;
    find('play').classList.add('loading');
    find('play').setAttribute('aria-label', '取消加载');
    try {
      await player.play(`/api/online/audio?${query}`, round.clipLength, (duration, heights) => {
        find('play').classList.replace('loading', 'playing');
        find('play').setAttribute('aria-label', '停止片段');
        waveform.classList.add('playing');
        drawWave(heights);
        const started = performance.now();
        const tick = now => {
          if (revision !== audioEpoch) return;
          const fraction = Math.min(1, (now - started) / (duration * 1000));
          waveform.style.setProperty('--progress', fraction);
          bars.forEach((bar, index) => bar.classList.toggle('heard', index / bars.length < fraction));
          if (fraction < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      }, () => {
        if (revision === audioEpoch) stopAudio();
      });
    } catch {
      if (revision !== audioEpoch) return;
      stopAudio();
      message('片段加载失败，请重试。');
    }
  }

  async function request(action, data, signal) {
    const response = await fetch(`/api/online/${action}`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(data), signal, cache: 'no-store',
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(Object.hasOwn(ERRORS, result.error) ? ERRORS[result.error] : '连接失败，请重试。');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function stopPoll() {
    epoch += 1;
    clearTimeout(timeout);
    polling?.abort();
    polling = undefined;
  }

  function schedulePoll() {
    if (!active || busy || room?.status === 'finished' || (!sessionCode && !queued)) return;
    clearTimeout(timeout);
    timeout = setTimeout(poll, room?.status === 'playing' ? 680 : 1150);
  }

  async function poll() {
    const revision = epoch;
    polling = new AbortController();
    try {
      const result = sessionCode
        ? await request('room', { code: sessionCode }, polling.signal)
        : await request('queue', queued, polling.signal);
      if (revision !== epoch) return;
      if (pollFailure) message();
      pollFailure = false;
      accept(result);
    } catch (error) {
      if (revision !== epoch || error.name === 'AbortError') return;
      if (sessionCode && [403, 404, 410].includes(error.status)) {
        resetRoom();
        message(error.message);
        return;
      }
      if (queued && error.status >= 400 && error.status < 500) {
        queued = null;
        save();
        renderLobby();
        message(error.message);
        return;
      }
      pollFailure = true;
      message(error instanceof TypeError ? '连接中断，正在重试。' : error.message);
    } finally {
      if (revision === epoch) {
        polling = undefined;
        schedulePoll();
      }
    }
  }

  function accept(result) {
    const timestamp = result.room?.serverNow ?? result.serverNow;
    if (Number.isFinite(timestamp)) clockAnchor = { value: timestamp, receivedAt: performance.now() };
    if (result.room) {
      const previousRoom = room;
      const wasQueued = Boolean(queued);
      const hadFocus = actionHadFocus || root.contains(document.activeElement);
      if (!room && sessionCode && !busy) message();
      room = result.room;
      sessionCode = room.code;
      queued = null;
      const previous = previousRoom?.round;
      const roundChanged = previousRoom?.code !== room.code || previous?.number !== room.round?.number;
      if (roundChanged) {
        input.value = '';
        closeOptions();
      }
      if (room.status !== 'playing' || roundChanged || previous?.clipLength !== room.round?.clipLength) {
        if (playing) stopAudio();
        if (room.status === 'playing') drawWave();
      }
      save();
      const guessAdded = !roundChanged && room.round?.myGuesses?.length > previous?.myGuesses?.length;
      renderRoom(guessAdded);
      if (active) showTransition(previousRoom, wasQueued, hadFocus);
    }
  }

  function showTransition(previous, wasQueued, hadFocus) {
    const newRoom = previous?.code !== room.code;
    const newRound = newRoom || previous?.round?.number !== room.round?.number;
    const statusChanged = previous?.status !== room.status;
    const focus = hadFocus || (wasQueued && document.activeElement === document.body);
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cue;
    let focusTarget;
    if (room.status === 'waiting' && newRoom && busy) {
      cue = 'waiting';
      focusTarget = 'room-code';
    } else if (room.status === 'playing' && (newRound || statusChanged) && (previous || wasQueued)) {
      cue = 'progress';
      focusTarget = 'round-label';
      text('announcement', `${wasQueued ? '已找到对手。' : ''}第 ${room.round.number} 局开始。`);
    } else if ((room.status === 'between' || room.status === 'finished') && previous && statusChanged) {
      cue = 'result';
      focusTarget = 'outcome';
      text('announcement', find('outcome').textContent);
    } else if (room.status === 'between' && previous?.round?.readyPlayerIds?.length !== room.round.readyPlayerIds.length) {
      const added = room.round.readyPlayerIds.find(id => !previous?.round?.readyPlayerIds?.includes(id));
      if (added) text('announcement', added === room.selfId ? '你已准备。' : '对手已准备。');
    }
    if (cue && !reducedMotion) {
      find(cue).animate?.([
        { clipPath: 'inset(0 24% 0 0)', opacity: .6 },
        { clipPath: 'inset(0 0 0 0)', opacity: 1 },
      ], { duration: 220, easing: 'cubic-bezier(.2,.82,.25,1)' });
    }
    if (focusTarget && focus) find(focusTarget).focus({ preventScroll: true });
  }

  function resetRoom() {
    room = undefined;
    sessionCode = '';
    queued = null;
    stopAudio();
    input.value = '';
    closeOptions();
    save();
    renderLobby();
  }

  async function perform(action, data, apply = accept) {
    if (busy) return;
    actionHadFocus = root.contains(document.activeElement);
    busy = true;
    stopPoll();
    message();
    renderLobby();
    if (room) renderRoom();
    try {
      const result = await request(action, data);
      apply(result);
    } catch (error) {
      message(error instanceof TypeError ? '连接失败，请重试。' : error.message);
      if (action === 'queue' || action === 'cancel') {
        queued = action === 'queue' ? null : queued;
        save();
      }
    } finally {
      busy = false;
      actionHadFocus = false;
      renderLobby();
      if (room) renderRoom();
      schedulePoll();
    }
  }

  function renderClock() {
    if (queued) {
      const elapsed = Math.max(0, Math.floor((Date.now() - queueStarted) / 1000));
      text('queue-time', formatTime(elapsed));
    }
    const round = room?.round;
    if (!round) return;
    const now = serverTime();
    if (room.status === 'playing') {
      const remaining = Math.max(0, Math.ceil((round.deadlineAt - now) / 1000));
      text('seconds', formatTime(remaining));
      find('seconds').classList.toggle('online-clock-urgent', remaining <= 10);
      const duration = (round.deadlineAt - round.startedAt) || 120000;
      const fraction = Math.min(1, Math.max(0, (round.deadlineAt - now) / duration));
      find('progress').style.setProperty('--time-left', fraction);
      if (remaining === 0) find('submit').disabled = true;
    }
    if (room.status === 'between') {
      const seconds = Number.isFinite(round.nextRoundAt) ? Math.max(0, Math.ceil((round.nextRoundAt - now) / 1000)) : null;
      text('next-status', seconds === null ? '' : `${seconds} 秒后开始下一局`);
    }
  }

  function renderRoom(animateGuess = false) {
    renderLobby();
    const waiting = room.status === 'waiting';
    find('waiting').hidden = !waiting;
    find('match').hidden = waiting;
    const inSeries = room.status === 'playing' || room.status === 'between';
    text('leave', inSeries ? '认输离开' : '离开房间');
    find('leave').disabled = busy;
    const self = room.players.find(person => person.id === room.selfId);
    const other = room.players.find(person => person.id !== room.selfId);
    if (waiting) {
      text('room-settings', `${MODES[room.mode]} · BO${room.bestOf}${room.mode === 'song' ? ' · ' + (TRACKS[room.track] ?? '随机音轨') : ''}`);
      text('room-code', room.code);
      const host = room.selfId === room.hostId;
      text('room-state', other ? (host ? '对手已加入' : '等待房主开始…') : '等待对手加入…');
      text('self-seat', host ? '房主' : '已加入');
      text('opponent-seat-label', other ? '对手' : '等待对手');
      text('opponent-seat-role', other ? (host ? '已加入' : '房主 · 等待开始') : '');
      find('opponent-seat').dataset.occupied = String(Boolean(other));
      find('start').hidden = !host;
      find('start').disabled = busy || !other;
      return;
    }
    const round = room.round;
    if (!round) return;
    const live = room.status === 'playing';
    text('self-score', String(self?.score ?? 0));
    text('opponent-score', String(other?.score ?? 0));
    text('series', `${MODES[room.mode]} · BO${room.bestOf}`);
    text('round-label', `第 ${round.number} 局`);
    for (const [element, participant] of [['self-ready', self], ['opponent-ready', other]]) {
      const status = find(element);
      const ready = round.readyPlayerIds.includes(participant?.id);
      status.hidden = room.status !== 'between';
      status.dataset.ready = String(ready);
      text(element, ready ? '已准备' : '未准备');
    }
    find('progress').hidden = !live;
    text('attempts', `剩余 ${Math.max(0, round.guessLimit - round.myGuesses.length)} 次`);
    text('opponent-attempts', `对手已猜 ${round.opponentGuessCount} 次`);
    find('audio').hidden = !(room.mode === 'song' && live);
    text('real-track', TRACKS[round.track] ?? '');
    text('clip-length', `${round.clipLength ?? 0} 秒`);
    find('play').disabled = busy;
    find('guess-form').hidden = !live;
    const exhausted = round.myGuesses.length >= round.guessLimit;
    find('submit').disabled = busy || exhausted;
    input.disabled = exhausted;
    input.placeholder = room.mode === 'character' ? '输入角色名或别名' : '输入曲名';
    find('result').hidden = live;
    if (!live) {
      closeOptions();
      const finished = room.status === 'finished';
      const winner = finished ? room.winnerId : round.winnerId;
      const winnerText = !winner ? '平局' : winner === room.selfId ? '你赢了' : '对手获胜';
      text('outcome', `${finished ? '对局结束' : '本局结束'} · ${winnerText}`);
      text('answer', round.answerId ? entryLabel(indexed[room.mode].get(round.answerId)) : '');
      if (finished) text('next-status', room.reason === 'forfeit' ? '有玩家离开了对局。' : '');
      const ready = round.readyPlayerIds.includes(room.selfId);
      find('ready').hidden = finished;
      find('ready').disabled = busy || ready;
      text('ready', ready ? '已准备' : '准备下一局');
    }
    renderHistory(round, animateGuess);
    renderSeries();
    renderClock();
  }

  function renderHistory(round, animateGuess) {
    const key = JSON.stringify([room.code, room.mode, round.number, round.myGuesses]);
    const slot = find('history');
    const hasReplay = room.status === 'finished' && room.history?.some(record =>
      record.number === round.number && Array.isArray(record.myGuesses) && Array.isArray(record.opponentGuesses));
    slot.hidden = Boolean(hasReplay) || round.myGuesses.length === 0;
    if (slot.hidden || key === lastHistory) return;
    lastHistory = key;
    slot.replaceChildren(guessTable(round.myGuesses, '我的猜测记录', animateGuess));
  }

  function guessTable(guesses, label, animateGuess = false) {
    const table = document.createElement('table');
    table.className = 'history-table';
    table.setAttribute('aria-label', label);
    const head = table.createTHead().insertRow();
    for (const label of room.mode === 'character' ? ['猜测', '乐队', '担当', '生日'] : ['猜测', '结果']) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = label;
      head.append(cell);
    }
    const body = table.createTBody();
    for (const [index, { entryId, feedback = {} }] of [...guesses].reverse().entries()) {
      const entry = indexed[room.mode].get(entryId);
      const row = body.insertRow();
      if (index === 0 && animateGuess) row.classList.add('online-guess-arrived');
      row.append(comparisonCell(entryLabel(entry)));
      if (room.mode === 'character' && entry) {
        const [month, day] = entry.birthday.split('-').map(Number);
        row.append(
          comparisonCell(BAND_NAMES[entry.band] ?? entry.band, feedback.band),
          comparisonCell(entry.instruments.map(value => INSTRUMENT_NAMES[value] ?? value).join('、'), feedback.instrument),
          comparisonCell(`${month} 月 ${day} 日`, feedback.birthday),
        );
      } else if (room.mode === 'song') {
        const result = comparisonCell(feedback.correct ? '猜对了' : '猜错了');
        result.className = feedback.correct ? 'match' : 'miss';
        row.append(result);
      }
    }
    return table;
  }

  function renderSeries() {
    const records = room.history ?? [];
    const list = find('series-results');
    list.hidden = room.status !== 'finished' || records.length === 0;
    if (list.hidden) return;
    const key = JSON.stringify([room.code, records]);
    if (key === lastSeries) return;
    lastSeries = key;
    const entries = records.map(record => {
      const item = document.createElement('li');
      const canReplay = Array.isArray(record.myGuesses) && Array.isArray(record.opponentGuesses);
      const row = document.createElement(canReplay ? 'summary' : 'div');
      row.className = 'online-series-row';
      const label = document.createElement('span');
      label.textContent = `第 ${record.number} 局`;
      const answer = document.createElement('strong');
      answer.textContent = entryLabel(indexed[room.mode].get(record.answerId));
      const outcome = document.createElement('span');
      outcome.dataset.result = record.winnerId ? record.winnerId === room.selfId ? 'won' : 'lost' : 'draw';
      outcome.textContent = { won: '胜', lost: '负', draw: '平' }[outcome.dataset.result];
      row.append(label, answer, outcome);
      if (canReplay) {
        const expansion = document.createElement('details');
        const replay = document.createElement('div');
        replay.className = 'online-round-replay';
        for (const [caption, guesses] of [['我的猜测', record.myGuesses], ['对手猜测', record.opponentGuesses]]) {
          const column = document.createElement('div');
          const title = document.createElement('h3');
          title.textContent = caption;
          column.append(title);
          if (guesses.length) column.append(guessTable(guesses, caption));
          else {
            const empty = document.createElement('p');
            empty.className = 'online-secondary';
            empty.textContent = '无猜测记录';
            column.append(empty);
          }
          replay.append(column);
        }
        expansion.append(row, replay);
        item.append(expansion);
      } else item.append(row);
      return item;
    });
    list.replaceChildren(...entries);
  }

  function closeOptions() {
    options = [];
    selected = -1;
    suggestions.replaceChildren();
    suggestions.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function updateOptions() {
    closeOptions();
    if (room?.status !== 'playing') return;
    const guessed = new Set(room.round.myGuesses.map(guess => guess.entryId));
    options = searchEntries(entries[room.mode], input.value).filter(entry => !guessed.has(entry.id)).slice(0, 7);
    if (!options.length) return;
    options.forEach((entry, index) => {
      const option = document.createElement('li');
      option.id = `online-option-${index}`;
      option.dataset.index = index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.textContent = entryLabel(entry);
      suggestions.append(option);
    });
    input.setAttribute('aria-expanded', 'true');
    suggestions.hidden = false;
  }

  function makeGuess(entry) {
    if (!entry || !room?.round || room.status !== 'playing') return;
    const { code, round } = room;
    if (serverTime() >= round.deadlineAt) return;
    if (round.myGuesses.some(guess => guess.entryId === entry.id)) {
      message('这项已经猜过了。');
      return;
    }
    perform('guess', { code, roundNumber: round.number, guessId: entry.id }, result => {
      input.value = '';
      closeOptions();
      accept(result);
      if (active && room.status === 'playing') input.focus({ preventScroll: true });
    });
  }

  function inviteLink() {
    const url = new URL(location.href);
    url.searchParams.set('room', room.code);
    url.hash = 'online';
    return url.href;
  }

  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      message(label);
    } catch {
      message(value);
    }
  }

  find('settings').addEventListener('change', renderLobby);
  find('create').addEventListener('click', () => perform('create', selection()));
  find('queue').addEventListener('click', () => {
    const focus = document.activeElement === find('queue');
    queued = selection();
    queueStarted = Date.now();
    save();
    perform('queue', queued).then(() => {
      if (active && queued && focus) find('cancel').focus();
    });
  });
  find('cancel').addEventListener('click', () => {
    const focus = document.activeElement === find('cancel');
    perform('cancel', queued, result => {
      if (result.room) accept(result);
      else {
        queued = null;
        save();
      }
    }).then(() => {
      if (active && !room && !queued && focus) find('queue').focus();
    });
  });
  find('join-form').addEventListener('submit', event => {
    event.preventDefault();
    const code = find('code-input').value.trim().toUpperCase();
    if (!CODE_PATTERN.test(code)) {
      message('请输入正确的 6 位房间码。');
      return;
    }
    perform('join', { code });
  });
  find('copy-code').addEventListener('click', () => copy(room.code, '已复制房间码。'));
  find('copy-link').addEventListener('click', () => copy(inviteLink(), '已复制邀请链接。'));
  find('start').addEventListener('click', () => perform('start', { code: room.code }));
  find('ready').addEventListener('click', () => perform('ready', { code: room.code, roundNumber: room.round.number }));
  find('leave').addEventListener('click', () => perform('leave', { code: room.code }, resetRoom));
  find('play').addEventListener('click', playAudio);
  input.addEventListener('focus', updateOptions);
  input.addEventListener('input', event => { if (!event.isComposing) updateOptions(); });
  input.addEventListener('compositionend', updateOptions);
  input.addEventListener('blur', closeOptions);
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') closeOptions();
    if (!options.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selected = selected < 0 && step < 0 ? options.length - 1 : (selected + step + options.length) % options.length;
      Array.from(suggestions.children).forEach((node, index) => node.setAttribute('aria-selected', String(index === selected)));
      const option = suggestions.children[selected];
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && selected >= 0) {
      event.preventDefault();
      makeGuess(options[selected]);
    }
  });
  suggestions.addEventListener('mousedown', event => event.preventDefault());
  suggestions.addEventListener('click', event => makeGuess(options[event.target.closest('[role="option"]')?.dataset.index]));
  find('guess-form').addEventListener('submit', event => {
    event.preventDefault();
    if (room?.status !== 'playing') return;
    const normalized = normalizeSearch(input.value);
    const exact = normalized && searchEntries(entries[room.mode], input.value).filter(entry =>
      [entry.zh, entry.jp, entry.title, ...(entry.aliases ?? [])].some(value => normalizeSearch(value) === normalized));
    if (exact?.length === 1) makeGuess(exact[0]);
    else message(exact?.length ? '请在候选列表中选择。' : '题库里没有这个名称。');
  });

  return {
    enter(code) {
      const invite = typeof code === 'string' ? code.trim().toUpperCase() : '';
      active = true;
      if (queued) restoreSelection(queued);
      clearInterval(clock);
      clock = setInterval(renderClock, 250);
      renderLobby();
      if (room) renderRoom();
      if (CODE_PATTERN.test(invite) && !sessionCode && !queued) {
        find('code-input').value = invite;
        perform('join', { code: invite });
      } else if ((sessionCode || queued) && !busy && !polling) {
        if (sessionCode && !room) message('正在重连…');
        poll();
      }
    },
    leaveView() {
      active = false;
      stopPoll();
      clearInterval(clock);
      stopAudio();
      closeOptions();
    },
  };
}
