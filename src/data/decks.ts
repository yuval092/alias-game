import enWords from './words.en.json';
import heWords from './words.he.json';

export type DeckLang = 'he' | 'en';

// Bundled starter decks. These are SAMPLE placeholder lists — a later agent
// replaces words.*.json with curated content. The signature below is the stable
// contract other modules import against.
const bundled: Record<DeckLang, string[]> = {
  he: heWords,
  en: enWords,
};

export function getDeckWords(lang: DeckLang): string[] {
  return bundled[lang];
}

export function getDeckLang(lang: string | null | undefined): DeckLang {
  return lang === 'he' ? 'he' : 'en';
}
