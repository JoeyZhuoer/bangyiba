import { Gamepad2, History, Swords, Trophy, UserRound } from 'lucide-react';
import { lazy, Suspense, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { characterPoolEntries, normalizeCharacterPool, normalizeSongPool, playableSongCount } from '../../dist/song-pools.mjs';
import { PresenceBadge, usePresence, type SoloActivity } from './Presence';
import { FriendsBadge, InviteToasts } from './Social';
import Appearance, { initialBandTheme, saveBandTheme } from './Appearance';
import BandArtwork, { type BandTheme, cardArt, CharacterAvatar } from './BandArtwork';
import LanguageMenu from './components/LanguageMenu';
import MenuCard from './components/MenuCard';
import Page from './components/Page';
import { accountRequest, claimGuestGames, type Account } from './accountClient';
import { loadCharacters, loadSongAssets, loadVoiceActors, useCatalogData } from './catalog';
import type { HistoryTarget } from './History';
import { LanguageProvider, localBandName, localEntryName, useI18n, type Messages } from './i18n';
import { songHash } from './songDifficulty';
import type { QuizCatalog, QuizMode, SongDifficulty } from './types';
import './ui/index.css';
import './ui/account.css';

const AccountPage = lazy(() => import('./Account'));
const HistoryPage = lazy(() => import('./History'));
const Leaderboard = lazy(() => import('./Leaderboard'));
const Online = lazy(() => import('./Online'));
const Solo = lazy(() => import('./Solo'));
const SoloLobby = lazy(() => import('./SoloLobby'));

const ROUTES = ['home', 'solo', 'character', 'voice', 'daily', 'song', 'online', 'account', 'leaderboard', 'history'] as const;
type Route = { view: typeof ROUTES[number]; mode?: QuizMode; pool?: string; difficulty?: SongDifficulty; historyTarget?: HistoryTarget };
const SOURCE_REPOSITORY = 'https://github.com/JoeyZhuoer/bangyiba';
const sourceRevision = import.meta.env.VITE_SOURCE_REVISION;
const SOURCE = sourceRevision ? `${SOURCE_REPOSITORY}/tree/${sourceRevision}` : SOURCE_REPOSITORY;
const messages: Messages = {
  '{band} 成员': ['{band} メンバー', '{band} members'],
  '主菜单': ['メインメニュー', 'Main Menu'],
  '源代码 · AGPL-3.0': ['ソースコード · AGPL-3.0', 'Source Code · AGPL-3.0'],
  '联系我': ['お問い合わせ', 'Contact me'],
  '无法加载登录状态。': ['ログイン状態を取得できません。', 'Could not check your sign-in status.'],
  '正在加载登录状态…': ['ログイン状態を確認中…', 'Checking sign-in…'],
  '题库加载失败，请刷新页面重试。': ['出題データを読み込めません。ページを更新してください。', 'Could not load the quiz data. Reload to try again.'],
  '正在加载题库…': ['出題データを読み込み中…', 'Loading quiz data…'],
  '正在加载页面…': ['ページを読み込み中…', 'Loading page…'],
};

function routeFromLocation(): Route {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?', 2);
  const [view] = path.split('/', 1);
  const pool = path.length > view.length ? path.slice(view.length + 1) : undefined;
  if (view === 'history' && pool !== undefined) {
    const [play, id, extra] = pool.split('/');
    if ((play === 'solo' || play === 'online') && id && extra === undefined) {
      try { return { view, historyTarget: { play, id: decodeURIComponent(id) } }; }
      catch { return { view }; }
    }
    return { view };
  }
  if (view === 'solo' && pool === undefined) {
    const options = new URLSearchParams(query);
    const mode = options.get('mode');
    return {
      view,
      mode: mode === 'song' || mode === 'voice' ? mode : 'character',
      difficulty: options.get('difficulty') === 'veteran' ? 'veteran' : 'normal',
    };
  }
  if (view === 'song') {
    const saved = new URLSearchParams(query).get('difficulty');
    const difficulty = saved === 'veteran' || (saved === null && pool) ? 'veteran' : 'normal';
    return { view, pool, difficulty };
  }
  if ((view === 'character' || view === 'voice') && pool !== undefined) return { view, pool };
  return { view: ROUTES.find(candidate => candidate === path) ?? 'home' };
}

function poolCount(catalog: QuizCatalog, mode: QuizMode, pool: string) {
  return mode === 'song' ? playableSongCount(catalog.songs.catalog, catalog.published, pool)
    : characterPoolEntries(mode === 'voice' ? catalog.voices : catalog.characters, pool).length;
}

function normalizedRoutePool(view: QuizMode | undefined, pool: string | undefined) {
  if (!view || pool === undefined) return null;
  try {
    const decoded = decodeURIComponent(pool);
    return view === 'song' ? normalizeSongPool(decoded) : normalizeCharacterPool(decoded);
  } catch { return null; }
}

const FEATURED_CAST = new Set(['kasumi', 'ran', 'aya', 'yukina', 'kokoro']);

function Home({ nav, band, characters }: {
  nav: ReactNode; band: BandTheme; characters: QuizCatalog['characters'];
}) {
  const { t, language } = useI18n(messages);
  const roster = band === 'blast'
    ? [...characters.filter(entry => FEATURED_CAST.has(entry.id)), ...characters.filter(entry => !FEATURED_CAST.has(entry.id))]
    : characters.filter(entry => entry.band === band);

  return <Page title={t('邦一把')} isHome className="home-page" nav={nav}>
    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-hero-copy">
        <h1 id="home-title" className="home-title">{t('邦一把')}</h1>
      </div>
      <div className="home-hero-art">
        <BandArtwork band={band} />
        <ul key={band} className="home-roster" tabIndex={roster.length > 5 ? 0 : undefined}
          aria-label={t('{band} 成员', { band: localBandName(band, language) })}>
          {roster.map(entry => {
            const name = localEntryName(entry, language);
            return <li key={entry.id}>
              <CharacterAvatar entry={entry} centered />
              <span className="home-roster-name" title={name}>{name}</span>
            </li>;
          })}
        </ul>
      </div>
    </section>
    <nav className="home-modes" aria-label={t('主菜单')}>
      <MenuCard href="#solo" title={t('单人模式')} color="#5ed39b" icon={<Gamepad2 size={26} />} art={cardArt(band, 0)} />
      <MenuCard href="#online" title={t('联机对战')} color="#a993f2" icon={<Swords size={26} />} art={cardArt(band, 2)} />
      <MenuCard href="#leaderboard" title={t('排行榜')} color="#f6c56a" icon={<Trophy size={26} />} art={cardArt(band, 3)} />
      <MenuCard href="#history" title={t('历史')} color="#f48db4" icon={<History size={26} />} art={cardArt(band, 1)} />
    </nav>
    <footer className="home-footer">
      <a href={SOURCE}>{t('源代码 · AGPL-3.0')}</a>
      <details className="home-contact">
        <summary>{t('联系我')}</summary>
        <span>QQ 3105296149</span>
      </details>
    </footer>
  </Page>;
}

function App() {
  const { t } = useI18n(messages);
  const [route, setRoute] = useState(routeFromLocation);
  const [band, setBandState] = useState(initialBandTheme);
  const activeThemeTransition = useRef<ViewTransition | null>(null);

  function setBand(next: BandTheme) {
    const root = document.documentElement;
    activeThemeTransition.current?.skipTransition();
    activeThemeTransition.current = null;
    delete root.dataset.themeSweep;
    if (next === band) return;

    const apply = () => {
      setBandState(next);
      saveBandTheme(next);
    };
    if (typeof document.startViewTransition !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply();
      return;
    }

    root.dataset.themeSweep = '';
    const transition = document.startViewTransition(() => {
      if (activeThemeTransition.current === transition) flushSync(apply);
    });
    activeThemeTransition.current = transition;
    void transition.ready.catch(() => { /* A skipped transition still applies its theme. */ });
    const clear = () => {
      if (activeThemeTransition.current !== transition) return;
      activeThemeTransition.current = null;
      delete root.dataset.themeSweep;
    };
    void transition.finished.then(clear, clear);
  }

  useEffect(() => () => {
    activeThemeTransition.current?.skipTransition();
    activeThemeTransition.current = null;
    delete document.documentElement.dataset.themeSweep;
  }, []);
  const pickerView = route.view === 'song' || route.view === 'character' || route.view === 'voice' ? route.view : undefined;
  const legacySoloSetup = !!pickerView && route.pool === undefined;
  const needsCharacters = legacySoloSetup || ['home', 'solo', 'character', 'daily', 'online'].includes(route.view);
  const needsSongs = legacySoloSetup || ['solo', 'song', 'online'].includes(route.view);
  const needsVoices = legacySoloSetup || ['solo', 'voice', 'online'].includes(route.view);
  const { data: characters, failed: charactersFailed } = useCatalogData(needsCharacters, loadCharacters);
  const { data: songAssets, failed: songsFailed } = useCatalogData(needsSongs, loadSongAssets);
  const { data: voices, failed: voicesFailed } = useCatalogData(needsVoices, loadVoiceActors);
  const catalog = useMemo<QuizCatalog>(() => ({
    characters: characters ?? [],
    voices: voices ?? [],
    songs: songAssets?.songs ?? { catalog: [] },
    published: songAssets?.published ?? {},
  }), [characters, voices, songAssets]);
  const countEntries = useCallback((mode: QuizMode, pool: string) => poolCount(catalog, mode, pool), [catalog]);
  const voiceRound = route.view === 'voice' && route.pool !== undefined;
  const catalogReady = (!needsCharacters || !!characters) && (!needsSongs || !!songAssets)
    && (!needsVoices || !!voices || (!voiceRound && voicesFailed));
  const dataError = (needsCharacters && charactersFailed) || (needsSongs && songsFailed) || (needsVoices && voicesFailed);
  const [account, setAccount] = useState<Account | null>();
  const [inRoom, setInRoom] = useState(false);
  const [accountError, setAccountError] = useState(false);
  const [sessionCheck, setSessionCheck] = useState<{ account?: Account | null }>({});
  const [resultsRevision, setResultsRevision] = useState(0);
  const accountChannel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    const routeChanged = () => setRoute(routeFromLocation());
    window.addEventListener('hashchange', routeChanged);
    return () => window.removeEventListener('hashchange', routeChanged);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const sync = () => {
      const style = document.documentElement.style;
      style.setProperty('--visual-viewport-height', Math.round(viewport.height) + 'px');
      style.setProperty('--visual-viewport-offset', Math.max(0, Math.round(viewport.offsetTop)) + 'px');
    };
    sync();
    viewport.addEventListener('resize', sync);
    viewport.addEventListener('scroll', sync);
    return () => {
      viewport.removeEventListener('resize', sync);
      viewport.removeEventListener('scroll', sync);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function settleSession() {
      const current = sessionCheck.account === undefined
        ? (await accountRequest<{ account: Account | null }>('session', { signal })).account
        : sessionCheck.account;
      if (signal.aborted) return;
      const imported = current ? await claimGuestGames(signal) : 0;
      if (signal.aborted) return;
      if (imported > 0) {
        setResultsRevision(value => value + 1);
        accountChannel.current?.postMessage('results');
      }
      setAccount(current);
    }
    void settleSession().catch(() => { if (!signal.aborted) setAccountError(true); });
    return () => controller.abort();
  }, [sessionCheck]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('bangyiba-account');
    accountChannel.current = channel;
    channel.onmessage = event => {
      if (event.data === 'results') {
        setResultsRevision(value => value + 1);
        return;
      }
      setAccount(undefined);
      setAccountError(false);
      setSessionCheck({});
    };
    return () => {
      accountChannel.current = null;
      channel.close();
    };
  }, []);

  function updateAccount(next: Account | null) {
    setAccount(next ? undefined : null);
    setAccountError(false);
    setSessionCheck({ account: next });
    accountChannel.current?.postMessage('changed');
  }

  function retrySession() {
    setAccountError(false);
    setSessionCheck({});
  }

  const difficulty = route.difficulty ?? 'normal';
  const normalizedPool = normalizedRoutePool(pickerView, route.pool);
  const activePool = pickerView && normalizedPool && catalogReady && countEntries(pickerView, normalizedPool) > 0
    ? normalizedPool : undefined;
  const soloActivity = useMemo<SoloActivity | null>(() => {
    if (!activePool || !pickerView) return null;
    return pickerView === 'song'
      ? { mode: 'song', pool: activePool, difficulty }
      : { mode: pickerView, pool: activePool };
  }, [activePool, pickerView, difficulty]);
  const presence = usePresence(account === undefined ? undefined : account?.id ?? null, soloActivity);

  useEffect(() => {
    const current = routeFromLocation();
    if (pickerView && catalogReady && route.pool !== undefined && route.pool !== activePool
      && current.view === pickerView && current.pool === route.pool && current.difficulty === route.difficulty) {
      const hash = pickerView === 'song' ? songHash(difficulty, activePool)
        : '#' + pickerView + (activePool ? '/' + activePool : '');
      history.replaceState(history.state, '', hash);
      setRoute(routeFromLocation());
    }
  }, [pickerView, route.pool, route.difficulty, catalogReady, activePool, difficulty]);

  const accountLabel = account?.username ?? t('登录');
  const nav = <>
    {account && <FriendsBadge key={account.id} accountId={account.id} />}
    <PresenceBadge key={account?.id ?? 'guest'} snapshot={presence} />
    <a className="btn btn-ghost btn-sm account-link" href="#account" aria-label={t(account ? '我的账号' : '登录')} data-tip={accountLabel}>
      <UserRound size={16} aria-hidden="true" /><span className="btn-text">{accountLabel}</span>
    </a>
    <Appearance band={band} onBandChange={setBand} />
    <LanguageMenu />
  </>;
  const loadPage = (page: ReactNode) => <Suspense fallback={<Page title={t('邦一把')} nav={nav} animate={false}>
    <p className="page-loading" role="status">{t('正在加载页面…')}</p>
  </Page>}>{page}</Suspense>;
  function renderPage() {
    if (route.view === 'home') return <Home nav={nav} band={band} characters={catalog.characters} />;
    if (route.view === 'leaderboard') return loadPage(<Leaderboard nav={nav} art={cardArt(band, 3)} revision={resultsRevision} />);
    if (account === undefined) return <Page title={t('邦一把')} nav={nav} animate={false}>
      {accountError ? <p className="notice" role="alert">{t('无法加载登录状态。')}
        <button className="btn btn-secondary btn-sm" type="button" onClick={retrySession}>{t('重试')}</button>
      </p> : <p className="page-loading" role="status">{t('正在加载登录状态…')}</p>}
    </Page>;
    if (route.view === 'account') return loadPage(<AccountPage account={account ?? null} onAccount={updateAccount} nav={nav} />);
    if (route.view === 'history') return loadPage(<HistoryPage key={account?.id ?? 'guest'} account={account ?? null} nav={nav}
      target={route.historyTarget} revision={resultsRevision} />);
    if (!catalogReady || (pickerView && route.pool !== undefined && !activePool)) return <Page title={t('邦一把')} nav={nav} animate={false}>
      <p className="page-loading" role="status">{t(dataError ? '题库加载失败，请刷新页面重试。' : '正在加载题库…')}</p>
    </Page>;

    const identity = account?.id ?? 'guest';
    if (route.view === 'online') return loadPage(<Online key={identity} {...catalog} accountId={account?.id} nav={nav} onRoomActivityChange={setInRoom} />);
    if (route.view === 'solo' || legacySoloSetup) return loadPage(<SoloLobby mode={pickerView ?? route.mode ?? 'character'} nav={nav}
      countEntries={countEntries} characters={catalog.characters} voices={catalog.voices}
      difficulty={difficulty} onChange={(mode, nextDifficulty) => {
        const query = new URLSearchParams({ mode, difficulty: nextDifficulty });
        history.replaceState(history.state, '', '#solo?' + query);
        setRoute({ view: 'solo', mode, difficulty: nextDifficulty });
      }} />);
    return loadPage(<Solo key={`${identity}/${route.view}/${activePool ?? ''}/${route.difficulty ?? ''}`} {...catalog} account={account ?? null}
      nav={nav} view={route.view} pool={activePool} difficulty={difficulty} />);
  }

  return <>
    {renderPage()}
    {account !== undefined && <InviteToasts key={account?.id ?? 'guest'} accountId={account?.id ?? null}
      inRoom={route.view === 'online' && inRoom} />}
  </>;
}

createRoot(document.getElementById('root')!).render(<LanguageProvider><App /></LanguageProvider>);
