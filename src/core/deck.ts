import { mulberry32 } from './rng';

/**
 * Returns a NEW shuffled copy of `words` (input is never mutated),
 * using Fisher–Yates driven by mulberry32(seed). Deterministic for the
 * same (words, seed) pair.
 */
export function shuffleDeck(words: string[], seed: number): string[] {
  const deck = words.slice();
  const rand = mulberry32(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

/** Number of complete 8-word cards in the deck. */
export function numCards(deck: string[]): number {
  return Math.floor(deck.length / 8);
}

/**
 * Treats the deck as a series of 8-word cards. The word is
 * `deck[ci * 8 + (spaceNumber - 1)]` where `ci` is `cardIndex` wrapped into
 * `[0, numCards)`. Empty (or incomplete) decks yield null.
 */
export function wordAt(deck: string[], cardIndex: number, spaceNumber: number): string | null {
  const n = numCards(deck);
  if (n === 0) return null;
  const ci = ((cardIndex % n) + n) % n;
  return deck[ci * 8 + (spaceNumber - 1)] ?? null;
}
