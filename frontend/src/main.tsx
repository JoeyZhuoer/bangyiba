import { Code2, Disc3, Swords, User } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { characterPoolEntries, isSongPool, normalizeCharacterPool, playableSongCount } from '../../dist/song-pools.mjs';
import Appearance, { BandThemeOptions, initialBandTheme, saveBandTheme, THEME_OPTIONS } from './Appearance';
import BandArtwork, { type BandTheme, CharacterAvatar } from './BandArtwork';
import { BAND_NAMES, INSTRUMENT_NAMES } from '../../dist/bands.mjs';
import MenuCard from './components/MenuCard';
import Page from './components/Page';
import Online from './Online';
import Solo, { previousCharacterPool } from './Solo';
import PoolLobby from './SongLobby';
import type { QuizCatalog, QuizMode } from './types';
import './ui/index.css';

const ROUTES = ['home', 'character', 'daily', 'song', 'online'] as const;
type Route = { view: typeof ROUTES[number]; pool?: string };
const UPSTREAM = 'https://github.com/shnlfriberg/csgofriberg/tree/4ef158e81cad607bbea1d52764a55a688a0fdc39/client';
const SOURCE = import.meta.env.VITE_SOURCE_OFFER === '1' ? '/source/bangyiba-source.tar.gz' : UPSTREAM;

function routeFromLocation(): Route {
  const route = location.hash.replace(/^#\/?/, '');
  const [view] = route.split('/', 1);
  if (route.length > view.length && (view === 'song' || view === 'character')) {
    return { view, pool: route.slice(view.length + 1) };
  }
  return { view: ROUTES.find(candidate => candidate === route) ?? 'home' };
}

function poolCount(catalog: QuizCatalog, mode: QuizMode, pool: string) {
  return mode === 'song' ? playableSongCount(catalog.songs.catalog, catalog.published, pool)
    : characterPoolEntries(catalog.characters, pool).length;
}

async function loadAsset<T>(name: string): Promise<T> {
  const response = await fetch('/data/' + name + '.json');
  if (!response.ok) throw new Error('Could not load ' + name);
  return response.json();
}

function Home({ nav, band, onBandChange, catalog }: {
  nav: ReactNode; band: BandTheme; onBandChange: (band: BandTheme) => void; catalog: QuizCatalog;
}) {
  const songCount = playableSongCount(catalog.songs.catalog, catalog.published, 'all');
  const bandCount = Object.keys(BAND_NAMES).length;
  const roster = band === 'blast' ? [] : catalog.characters.filter(entry => entry.band === band);
  const theme = THEME_OPTIONS[band];

  return <Page title="邦一把" isHome className="home-page" nav={nav}>
    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-hero-copy">
        <p className="eyebrow">{band === 'blast' ? 'BanG Dream! 猜谜游戏' : theme.name}</p>
        <h1 id="home-title" className="home-title">邦一把</h1>
        <p className="home-lede">猜角色、听分轨、和朋友联机对战。</p>
        <dl className="home-stats">
          <div><dt>乐队</dt><dd>{bandCount}</dd></div>
          <div><dt>角色</dt><dd>{catalog.characters.length}</dd></div>
          <div><dt>分轨曲</dt><dd>{songCount}</dd></div>
        </dl>
      </div>
      <div className="home-hero-art">
        <BandArtwork band={band} />
        {roster.length > 0 ? <ul className="home-roster" aria-label={theme.name + ' 成员'}>
          {roster.map(entry => <li key={entry.id}>
            <CharacterAvatar entry={entry} />
            <span className="home-roster-name">{entry.zh}</span>
            <span className="home-roster-role">{(entry.instruments ?? []).map(role => INSTRUMENT_NAMES[role] ?? role).join(' · ')}</span>
          </li>)}
        </ul> : <div className="home-cast" aria-hidden="true">
          {catalog.characters.map(entry => <CharacterAvatar key={entry.id} entry={entry} size="sm" />)}
        </div>}
      </div>
    </section>
    <nav className="home-modes" aria-label="开始游戏">
      <MenuCard href="#character" title="猜角色" color="#5ed39b" icon={<User size={26} />}
        description="六次机会，按乐队、担当和生日逐步锁定答案。"
        meta={catalog.characters.length + ' 位角色'} tags={['乐队', '担当', '生日']} />
      <MenuCard href="#song" title="分轨猜曲" color="#f48db4" icon={<Disc3 size={26} />}
        description="同一段 15 秒，猜错一次多一条音轨。"
        meta={songCount ? songCount + ' 首' : '音轨准备中'} tags={['鼓', '+ 贝斯', '+ 吉他']} />
      <MenuCard href="#online" title="联机对战" color="#a993f2" icon={<Swords size={26} />}
        description="房间码邀请好友，或按玩法和题池随机匹配。"
        meta="双人" tags={['BO1', 'BO3', 'BO5', 'BO7']} />
    </nav>
    <section className="home-bands" aria-labelledby="home-bands-title">
      <h2 id="home-bands-title" className="section-title">乐队主题<span className="muted">选择后整站换色</span></h2>
      <BandThemeOptions band={band} onBandChange={onBandChange} className="band-strip" />
    </section>
  </Page>;
}

function App() {
  const [route, setRoute] = useState(routeFromLocation);
  const [band, setBandState] = useState(initialBandTheme);
  const setBand = (next: BandTheme) => { setBandState(next); saveBandTheme(next); };
  const [catalog, setCatalog] = useState<QuizCatalog>();
  const [dataError, setDataError] = useState(false);

  useEffect(() => {
    const routeChanged = () => setRoute(routeFromLocation());
    window.addEventListener('hashchange', routeChanged);
    return () => window.removeEventListener('hashchange', routeChanged);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const sync = () => document.documentElement.style.setProperty('--visual-viewport-height', Math.round(viewport.height) + 'px');
    sync();
    viewport.addEventListener('resize', sync);
    return () => viewport.removeEventListener('resize', sync);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadAsset<QuizCatalog['characters']>('characters'),
      loadAsset<QuizCatalog['songs']>('songs'),
      loadAsset<QuizCatalog['published']>('published-tracks'),
    ]).then(([characters, songs, published]) => {
      if (active) setCatalog({ characters, songs, published });
    }).catch(() => { if (active) setDataError(true); });
    return () => { active = false; };
  }, []);

  const pickerView = route.view === 'song' || route.view === 'character' ? route.view : undefined;
  const normalizedPool = pickerView === 'character' ? normalizeCharacterPool(route.pool)
    : isSongPool(route.pool) ? route.pool : undefined;
  const activePool = pickerView && normalizedPool && catalog && poolCount(catalog, pickerView, normalizedPool) > 0
    ? normalizedPool : undefined;

  useEffect(() => {
    const currentPath = location.hash.replace(/^#\/?/, '');
    if (pickerView && catalog && route.pool !== undefined && route.pool !== activePool
      && currentPath === pickerView + '/' + route.pool) {
      history.replaceState(history.state, '', '#' + pickerView + (activePool ? '/' + activePool : ''));
      setRoute({ view: pickerView, pool: activePool });
    }
  }, [pickerView, route.pool, catalog, activePool]);

  const nav = <>
    <a className="btn btn-ghost btn-sm" href={SOURCE} aria-label="源代码 · AGPL-3.0" title="源代码 · AGPL-3.0">
      <Code2 size={16} aria-hidden="true" /><span className="btn-text">源代码</span>
    </a>
    <Appearance band={band} onBandChange={setBand} />
  </>;
  if (!catalog) return <Page title="邦一把" nav={nav} isHome>
    <p className="page-loading" role="status">{dataError ? '题库加载失败，请刷新页面重试。' : '正在加载题库…'}</p>
  </Page>;

  if (route.view === 'online') return <Online {...catalog} nav={nav} />;
  if (route.view === 'home') {
    return <Home nav={nav} band={band} onBandChange={setBand} catalog={catalog} />;
  }
  if (pickerView && !activePool) return <PoolLobby key={pickerView} mode={pickerView} nav={nav}
    countEntries={id => poolCount(catalog, pickerView, id)} characters={catalog.characters}
    initialPool={pickerView === 'character' ? previousCharacterPool(catalog.characters) : 'all'} />;
  return <Solo key={route.view + '/' + (activePool ?? '')} {...catalog} nav={nav} view={route.view} pool={activePool} />;
}

createRoot(document.getElementById('root')!).render(<App />);
