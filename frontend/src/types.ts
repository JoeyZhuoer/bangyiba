export interface Entry {
  id: string;
  band: string;
  zh?: string;
  jp?: string;
  title?: string;
  aliases: string[];
  birthday?: string;
  instruments?: string[];
}

export type QuizMode = 'character' | 'song';
export type Track = 'guitar' | 'bass' | 'drums';
export type TrackChoice = Track | 'random';
export type PublishedTracks = Record<string, Partial<Record<Track, string>>>;

export interface QuizCatalog {
  characters: Entry[];
  songs: { catalog: Entry[] };
  published: PublishedTracks;
}
