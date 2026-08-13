import { describe, it, expect } from 'vitest';
import { shuffleDeck, numCards, wordAt } from '../../src/core/deck';
import { mulberry32 } from '../../src/core/rng';

describe('rng', () => {
  it('mulberry32 is deterministic and in [0, 1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 5 }, () => a());
    const seqB = Array.from({ length: 5 }, () => b());
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('different seeds produce different sequences', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('deck', () => {
  const words = Array.from({ length: 24 }, (_, i) => `w${i}`);

  it('numCards floors the deck length by 8', () => {
    expect(numCards(words)).toBe(3);
    expect(numCards(Array.from({ length: 16 }, (_, i) => `w${i}`))).toBe(2);
    expect(numCards([])).toBe(0);
    expect(numCards(['a', 'b', 'c'])).toBe(0);
  });

  it('shuffleDeck is deterministic and does not mutate the input', () => {
    const before = words.slice();
    const a = shuffleDeck(words, 7);
    const b = shuffleDeck(words, 7);
    expect(a).toEqual(b);
    expect(words).toEqual(before); // input untouched
    expect(a).not.toEqual(words); // 24 distinct items: collision essentially impossible
    expect([...a].sort()).toEqual([...words].sort()); // same multiset
  });

  it('different seeds produce different shuffles', () => {
    const a = shuffleDeck(words, 1);
    const b = shuffleDeck(words, 2);
    expect(a).not.toEqual(b);
  });

  it('wordAt groups 8 words per card and wraps cardIndex', () => {
    const deck = Array.from({ length: 16 }, (_, i) => `w${i}`); // 2 cards
    expect(wordAt(deck, 0, 1)).toBe('w0');
    expect(wordAt(deck, 0, 8)).toBe('w7');
    expect(wordAt(deck, 1, 1)).toBe('w8');
    expect(wordAt(deck, 1, 8)).toBe('w15');
    // wrap around: cardIndex 2 -> card 0
    expect(wordAt(deck, 2, 1)).toBe('w0');
    // negative wrap: -1 -> card 1
    expect(wordAt(deck, -1, 1)).toBe('w8');
  });

  it('wordAt with an empty (or incomplete) deck returns null', () => {
    expect(wordAt([], 0, 1)).toBeNull();
    expect(wordAt(['a', 'b', 'c', 'd'], 0, 1)).toBeNull(); // < 8 words -> numCards 0
  });
});
