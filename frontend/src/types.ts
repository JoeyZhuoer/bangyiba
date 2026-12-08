export interface Entry {
  id: string;
  band: string;
  zh?: string;
  jp?: string;
  title?: string;
  aliases: string[];
  albums?: string[];
  debutCompilation?: string;
  gameRelease?: true;
  openingTrack?: Track;
  releaseYear?: number;
  birthday?: string;
  instruments?: string[];
  school?: string | null;
  age?: number | null;
  ageAsOf?: string;
  ageRange?: [number, number];
  height?: number | null;
  birthDate?: string;
  agency?: string;
  origin?: string;
}

export type QuizMode = 'character' | 'song' | 'voice';
export type SongDifficulty = 'normal' | 'veteran';
export type Track = 'drums' | 'bass' | 'keys' | 'guitar' | 'vocals';
export type TrackChoice = Track | 'random';
export type PublishedTracks = Record<string, Partial<Record<Track, string>>>;

export interface QuizCatalog {
  characters: Entry[];
  voices: Entry[];
  songs: { catalog: Entry[] };
  published: PublishedTracks;
}
