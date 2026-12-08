import { useEffect, useState } from 'react';
import { sitePath } from './sitePath';
import type { QuizCatalog } from './types';

type CatalogData = {
  characters: QuizCatalog['characters'];
  'voice-actors': QuizCatalog['voices'];
  songs: QuizCatalog['songs'];
  'published-tracks': QuizCatalog['published'];
};
type CatalogReply<T> = { data: T; revision: string | null };
const requests = new Map<keyof CatalogData, Promise<CatalogReply<unknown>>>();

function loadCatalogFile<K extends keyof CatalogData>(name: K, reload = false) {
  const existing = requests.get(name);
  if (existing && !reload) return existing as Promise<CatalogReply<CatalogData[K]>>;

  const pending = fetch(sitePath('data/' + name + '.json'), reload ? { cache: 'reload' } : undefined)
    .then(async response => {
      if (!response.ok) throw new Error('Could not load ' + name);
      return {
        data: await response.json() as CatalogData[K],
        revision: response.headers.get('X-Bangyiba-Catalog-Revision'),
      };
    }).catch(error => {
      if (requests.get(name) === pending) requests.delete(name);
      throw error;
    });
  requests.set(name, pending);
  return pending;
}

export async function loadCharacters() {
  return (await loadCatalogFile('characters')).data;
}

export async function loadVoiceActors() {
  return (await loadCatalogFile('voice-actors')).data;
}

export async function loadSongNames() {
  return (await loadCatalogFile('songs')).data.catalog;
}

export async function loadSongAssets() {
  for (const reload of [false, true]) {
    const [songs, tracks] = await Promise.all([
      loadCatalogFile('songs', reload), loadCatalogFile('published-tracks', reload),
    ]);
    if (songs.revision === tracks.revision) return { songs: songs.data, published: tracks.data };
  }
  requests.delete('songs');
  requests.delete('published-tracks');
  throw new Error('Song catalog and published tracks are from different revisions');
}

export function useCatalogData<T>(needed: boolean, load: () => Promise<T>) {
  const [result, setResult] = useState<{ data?: T; failed?: boolean }>({});
  useEffect(() => {
    if (!needed || result.data) return;
    let active = true;
    load().then(data => { if (active) setResult({ data }); })
      .catch(() => { if (active) setResult({ failed: true }); });
    return () => { active = false; };
  }, [needed, load, result.data]);
  return result;
}
