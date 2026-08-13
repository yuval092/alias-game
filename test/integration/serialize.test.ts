import { describe, it, expect } from 'vitest';
import { initialState, shuffleDeck, wordAt } from '../../src/core';
import type { Config, GameState } from '../../src/core';
import { toRTDB, fromRTDB, roomMeta } from '../../src/net/serialize';

const config: Config = {
  timerSec: 60,
  exactFinish: false,
  skipPenalty: true,
  firstWordNum: 1,
  boardSize: 45,
  stealingSpaces: [12, 24, 36],
  maxTeams: 4,
};

/**
 * Reconstructs the nested RTDB snapshot shape that `snap.val()` returns after
 * an `update()` of the flat dotted-path payload produced by `toRTDB`. This
 * lets us test the true round-trip without touching Firebase.
 */
function unflatten(payload: Record<string, unknown>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [dotPath, value] of Object.entries(payload)) {
    const parts = dotPath.split('/');
    let node: Record<string, unknown> = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      const cur = node[k];
      node[k] = cur !== null && typeof cur === 'object' && !Array.isArray(cur) ? cur : {};
      node = node[k] as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = value;
  }
  return root;
}

/** A representative mid-game snapshot exercising every serializable field. */
function midGameState(): GameState {
  return {
    phase: 'explain',
    config,
    teams: {
      a: { id: 'a', name: 'One', color: 'orange', icon: 'star', pawnPos: 5, present: true, nextTurnStealing: false },
      b: { id: 'b', name: 'Two', color: 'blue', icon: 'moon', pawnPos: 3, present: false, nextTurnStealing: true },
    },
    order: ['a', 'b'],
    deckSeed: 7,
    turn: {
      type: 'normal',
      teamId: 'a',
      spaceNumber: 5,
      cardIndex: 2,
      correct: 3,
      mistakes: 1,
      skips: 0,
      awards: { b: 2 },
      currentWord: 'theWord',
      currentResolved: false,
      endsAt: 5_000,
    },
    timeoutWord: null,
    lastResult: { moved: { a: 4 } },
    winner: null,
  };
}

describe('toRTDB / fromRTDB', () => {
  it('round-trips a mid-game state to identity', () => {
    const state = midGameState();
    const payload = toRTDB(state);
    expect(fromRTDB(unflatten(payload))).toEqual(state);
  });

  it('registers the two coarse/fine phase mirrors', () => {
    const payload = toRTDB({ ...midGameState(), phase: 'timeoutSteal' });
    expect(payload['game/phase']).toBe('timeoutSteal');
    expect(payload['meta/state']).toBe('playing');

    const over = toRTDB({ ...midGameState(), phase: 'gameOver' });
    expect(over['meta/state']).toBe('ended');

    const lobby = toRTDB(initialState());
    expect(lobby['meta/state']).toBe('lobby');
    expect(lobby['game/phase']).toBe('lobby');
  });

  it('writes teams field-by-field and preserves the drop-joinedAt invariants', () => {
    const state = midGameState();
    const payload = toRTDB(state);
    // The team `id` is intentionally dropped (the node key IS the id).
    expect(payload['teams/a/id']).toBeUndefined();
    expect(payload['teams/a/pawnPos']).toBe(5);
    expect(payload['teams/a/present']).toBe(true);
    expect(payload['teams/a/nextTurnStealing']).toBe(false);
    // joinedAt is not carried by toRTDB (set once at join, preserved server-side).
    expect(payload['teams/a/joinedAt']).toBeUndefined();
  });

  it('emits turn: null and nulls for absent single-value fields', () => {
    const withNullTurn = initialState();
    withNullTurn.teams = { a: midGameState().teams.a };
    withNullTurn.order = ['a'];
    const payload = toRTDB(withNullTurn);
    expect(payload.turn).toBeNull();
    expect(payload['game/winner']).toBeNull();
    expect(payload['game/timeoutWord']).toBeNull();
    expect(payload['game/lastResult']).toBeNull();
  });

  it('fromRTDB of empty / null / partial snapshots yields a valid initialState', () => {
    expect(fromRTDB(null)).toEqual(initialState());
    expect(fromRTDB({})).toEqual(initialState());
    expect(fromRTDB({ meta: { state: 'lobby' } })).toEqual(initialState());

    // A node with only a partial config still produces a fully valid state.
    const partial = fromRTDB({ config: { timerSec: 30 } });
    expect(partial.phase).toBe('lobby');
    expect(partial.config.timerSec).toBe(30);
    expect(partial.config.boardSize).toBe(config.boardSize);
    expect(partial.turn).toBeNull();
    expect(partial.teams).toEqual({});
  });

  it('falls back from coarse meta.state to a fine phase', () => {
    const s = fromRTDB({ meta: { state: 'playing' } });
    expect(s.phase).toBe('explain');
    expect(fromRTDB({ meta: { state: 'ended' } }).phase).toBe('gameOver');
    expect(fromRTDB({ meta: { state: 'lobby' } }).phase).toBe('lobby');
  });

  it('round-trip is idempotent (applying fromRTDB twice is stable)', () => {
    const once = fromRTDB(unflatten(toRTDB(midGameState())));
    expect(fromRTDB(unflatten(toRTDB(once)))).toEqual(once);
  });
});

describe('roomMeta', () => {
  it('resolves bundled vs custom deck sources + words', () => {
    const meta = roomMeta({
      meta: { lang: 'he', deckSource: 'custom' },
      deck: { words: ['w1', 'w2', 'w3'] },
    });
    expect(meta.lang).toBe('he');
    expect(meta.deckSource).toBe('custom');
    expect(meta.deckWords).toEqual(['w1', 'w2', 'w3']);
  });

  it('defaults bundled source to the meta lang', () => {
    const meta = roomMeta({ meta: { lang: 'he' } });
    expect(meta.deckSource).toBe('bundled:he');
    expect(meta.deckWords).toEqual([]);
  });
});

describe('word-secrecy derivation', () => {
  it('derives the active word from cardIndex + spaceNumber on the local deck', () => {
    const words = Array.from({ length: 24 }, (_, i) => `w${i}`);
    const deck = shuffleDeck(words, 7);
    // wordAt groups 8 per card: deck[ci*8 + space - 1].
    for (let space = 1; space <= 8; space++) {
      const cardIndex = 2;
      const expected = deck[cardIndex * 8 + (space - 1)];
      expect(wordAt(deck, cardIndex, space)).toBe(expected);
    }
  });

  it('a non-active team derives the word from cardIndex+spaceNumber when currentWord is hidden (null)', () => {
    // Security rules hand non-active teams a turn whose currentWord is null.
    const raw = Array.from({ length: 24 }, (_, i) => `w${i}`);
    const deck = shuffleDeck(raw, 7);
    const state = midGameState();
    const turn = state.turn!;
    const nested = unflatten(toRTDB(state));
    (nested.turn as Record<string, unknown>).currentWord = null;
    const hidden = fromRTDB(nested);
    expect(hidden.turn!.currentWord).toBeNull();
    // The store always derives the word locally from cardIndex + spaceNumber.
    expect(wordAt(deck, hidden.turn!.cardIndex, hidden.turn!.spaceNumber)).toBe(
      wordAt(deck, turn.cardIndex, turn.spaceNumber),
    );
    expect(wordAt(deck, hidden.turn!.cardIndex, hidden.turn!.spaceNumber)).toBe(deck[2 * 8 + 4]);
  });
});