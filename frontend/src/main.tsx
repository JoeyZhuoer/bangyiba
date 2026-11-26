import { Code2, Disc3, Swords, User } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { characterPoolEntries, isSongPool, normalizeCharacterPool, playableSongCount } from '../../dist/song-pools.mjs';
import Appearance, { initialBandTheme } from './Appearance';
import BandArtwork, { type BandTheme } from './BandArtwork';
import MenuCard from './components/MenuCard';
import Page from './components/Page';
import Online from './Online';
import Solo, { previousCharacterPool } from './Solo';
import PoolLobby from './SongLobby';
import type { QuizCatalog, QuizMode } from './types';
import './styles/index.css';
import './band-style.css';
import './bang-ui.css';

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

function Home({ nav, withAudio, band }: { nav: ReactNode; withAudio: boolean; band: BandTheme }) {
  const go = (route: string) => { location.hash = route; };

  return <Page title="邦多利" className="home-page" nav={nav} showHome={false}>
    <div className={band === 'blast' ? 'home-hero' : 'home-hero bang-band-hero'}>
      <h1>邦一把</h1>
      <BandArtwork band={band} />
    </div>
    <nav className="menu-grid bang-menu-grid" aria-label="开始游戏">
      <MenuCard title="猜角色" color="#78db9f" icon={<User size={22} />} onClick={() => go('character')} />
      <MenuCard title="分轨猜曲" subtitle={withAudio ? undefined : '音轨准备中'} color="#f48db4" icon={<Disc3 size={22} />} onClick={() => go('song')} />
      <MenuCard title="联机对战" color="#ad99f1" icon={<Swords size={22} />} onClick={() => go('online')} />
    </nav>
  </Page>;
}

function App() {
  const [route, setRoute] = useState(routeFromLocation);
  const [band, setBand] = useState(initialBandTheme);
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
    <a className="btn btn-ghost btn-sm bang-code-link" href={SOURCE} aria-label="源代码 · AGPL-3.0">
      <Code2 size={16} aria-hidden="true" /><span className="btn-text">源代码</span>
    </a>
    <Appearance band={band} onBandChange={setBand} />
  </>;
  if (!catalog) return <Page title="邦一把" nav={nav} showHome={false}>
    <p className="page-loading" role="status">{dataError ? '题库加载失败，请刷新页面重试。' : '正在加载题库…'}</p>
  </Page>;

  if (route.view === 'online') return <Online {...catalog} nav={nav} />;
  if (route.view === 'home') {
    const withAudio = playableSongCount(catalog.songs.catalog, catalog.published, 'all') > 0;
    return <Home nav={nav} withAudio={withAudio} band={band} />;
  }
  if (pickerView && !activePool) return <PoolLobby key={pickerView} mode={pickerView} nav={nav}
    countEntries={id => poolCount(catalog, pickerView, id)}
    initialPool={pickerView === 'character' ? previousCharacterPool(catalog.characters) : 'all'} />;
  return <Solo key={route.view + '/' + (activePool ?? '')} {...catalog} nav={nav} view={route.view} pool={activePool} />;
}

createRoot(document.getElementById('root')!).render(<App />);
