import { describe, it, expect } from 'vitest';
import type { Action, GameState, ReduceCtx, Team, TeamColor } from '../../src/core';
import { initialState, reduce, shuffleDeck } from '../../src/core';
import { getDeckWords } from '../../src/data/decks';
import type { RoomMeta } from '../../src/net/serialize';
import {
  GameStore,
  remainingSeconds,
  type RoomClientLike,
  type GameStoreOptions,
} from '../../src/store/gameStore';

const SEED = 7;
const NOW = 10_000;
const WORDS = getDeckWords('en');
const DECK = shuffleDeck(WORDS, SEED);

const seedMeta: RoomMeta = {
  lang: 'en',
  deckSource: 'bundled:en',
  deckWords: [],
  createdAt: 0,
};

function team(id: string, color: TeamColor): Team {
  return { id, name: id, color, icon: id, pawnPos: 0, present: true, nextTurnStealing: false };
}

const ctx = (now: number, deck = DECK): ReduceCtx => ({ now, deck });

/** Fake client that captures writes (no network, no echo back to the store). */
class FakeClient implements RoomClientLike {
  writes: { code: string; state: GameState; action: Action; ctx: ReduceCtx }[] = [];
  constructor(private seed: { state: GameState; meta: RoomMeta } = { state: initialState(), meta: seedMeta }) {}
  subscribeDetailed(_code: string, cb: (p: { state: GameState; meta: RoomMeta }) => void): () => void {
    cb({ state: this.seed.state, meta: this.seed.meta });
    return () => {};
  }
  async joinRoom(): Promise<void> {}
  async createRoom(): Promise<void> {}
  async leaveRoom(): Promise<void> {}
  async dispatch(code: string, state: GameState, action: Action, c: ReduceCtx): Promise<void> {
    this.writes.push({ code, state, action, ctx: c });
  }
}

function makeStore(fake: FakeClient, overrides: Partial<GameStoreOptions> = {}): GameStore {
  return new GameStore({
    client: fake,
    roomCode: 'XXXXX',
    lang: 'en',
    myUid: 'a',
    now: () => NOW,
    ...overrides,
  });
}

describe('GameStore', () => {
  it('drives a sequence of actions through dispatch matching an independent reduce run', async () => {
    const fake = new FakeClient();
    const store = makeStore(fake);

    expect(store.getSnapshot().myUid).toBe('a');
    expect(store.getSnapshot().roomCode).toBe('XXXXX');
    expect(store.getSnapshot().lang).toBe('en');

    let expected: GameState = initialState();
    const dispatch = async (a: Action) => {
      expected = reduce(expected, a, ctx(NOW, DECK));
      await store.dispatch(a);
      expect(store.getSnapshot().state).toEqual(expected);
    };

    await dispatch({ type: 'joinTeam', team: team('a', 'orange') });
    await dispatch({ type: 'joinTeam', team: team('b', 'blue') });
    await dispatch({ type: 'startGame', deckSeed: SEED });

    // After startGame the store's Z deck matches the seeded shuffle.
    expect(store.getSnapshot().deck).toEqual(DECK);

    await dispatch({ type: 'wordCorrect' });
    await dispatch({ type: 'wordSkip' });
    await dispatch({ type: 'resolve' });

    // Explain phase ended -> result; a moved +0, b +0, pawnPos unchanged on start.
    expect(store.getSnapshot().state.phase).toBe('result');
    // The final write persisted the reducer result, with the PRE-action state.
    const last = fake.writes[fake.writes.length - 1];
    expect(last.action.type).toBe('resolve');
    expect(last.ctx.deck).toEqual(DECK);
    expect(last.state.phase).toBe('explain');
  });

  it('an invalid action is a no-op: no local change and no network write', async () => {
    const fake = new FakeClient();
    const store = makeStore(fake);

    // Only one team -> startGame is invalid (needs >= 2).
    await store.dispatch({ type: 'joinTeam', team: team('a', 'orange') });
    expect(fake.writes).toHaveLength(1); // the joinTeam write happened

    const before = store.getSnapshot().state;
    await store.dispatch({ type: 'startGame', deckSeed: SEED }); // invalid: order.length < 2
    expect(store.getSnapshot().state).toBe(before); // same reference — no re-render / no change
    expect(fake.writes).toHaveLength(1); // no new write

    // wordCorrect inside a lobby is also invalid.
    await store.dispatch({ type: 'wordCorrect' });
    expect(store.getSnapshot().state).toBe(before);
    expect(fake.writes).toHaveLength(1);
  });

  it('writes carry the pre-action state and a consistent ctx through the single write path', async () => {
    const fake = new FakeClient({ state: initialState(), meta: seedMeta });
    const store = makeStore(fake);

    await store.dispatch({ type: 'joinTeam', team: team('a', 'orange') });
    await store.dispatch({ type: 'joinTeam', team: team('b', 'blue') });
    await store.dispatch({ type: 'startGame', deckSeed: SEED });

    const [joinA, joinB, start] = fake.writes;
    expect(joinA.action.type).toBe('joinTeam');
    expect(joinB.action.type).toBe('joinTeam');
    expect(start.action.type).toBe('startGame');
    // startGame was issued with a deck pre-shuffled to SEED and no-op-proof now.
    expect(start.ctx.deck).toEqual(DECK);
    expect(start.ctx.now).toBe(NOW);
  });

  it('reverts optimistic state and surfaces an error when a write is rejected (C3)', async () => {
    class RejectingClient extends FakeClient {
      async dispatch(): Promise<void> {
        throw new Error('permission denied');
      }
    }
    const store = makeStore(new RejectingClient());

    // joinTeam applies optimistically, then the rejection rolls it back.
    await expect(
      store.dispatch({ type: 'joinTeam', team: team('a', 'orange') }),
    ).rejects.toThrow('permission denied');

    // The phantom optimistic state is gone and the error is surfaced.
    expect(store.getSnapshot().error).toBe('permission denied');
    expect(store.getSnapshot().state.teams.a).toBeUndefined();
    expect(store.getSnapshot().state.order).toEqual([]);
  });

  it('updates the deck when deckSeed changes but keeps it stable otherwise', async () => {
    const fake = new FakeClient();
    const store = makeStore(fake);
    await store.dispatch({ type: 'joinTeam', team: team('a', 'orange') });
    await store.dispatch({ type: 'joinTeam', team: team('b', 'blue') });

    const deckBefore = store.getSnapshot().deck;
    await store.dispatch({ type: 'startGame', deckSeed: SEED });
    expect(store.getSnapshot().deck).toEqual(shuffleDeck(WORDS, SEED));
    expect(store.getSnapshot().deck).not.toEqual(deckBefore);

    const stable = store.getSnapshot().deck;
    await store.dispatch({ type: 'wordCorrect' });
    expect(store.getSnapshot().deck).toBe(stable); // same reference: seed & source unchanged
  });
});

describe('remainingSeconds', () => {
  const turn = {
    type: 'normal' as const,
    teamId: 'a',
    spaceNumber: 1,
    cardIndex: 0,
    correct: 0,
    mistakes: 0,
    skips: 0,
    awards: {},
    currentWord: 'x',
    currentResolved: false,
    endsAt: 10_000,
  };

  it('is 0 with no turn or no deadline', () => {
    expect(remainingSeconds(null, NOW)).toBe(0);
    expect(remainingSeconds({ ...turn, endsAt: null }, NOW)).toBe(0);
  });

  it('counts whole seconds remaining, floored at 0 when past', () => {
    expect(remainingSeconds(turn, 9_500)).toBe(1); // 500ms left -> ceil(0.5) = 1
    expect(remainingSeconds(turn, 9_000)).toBe(1); // 1000ms left
    expect(remainingSeconds(turn, 8_999)).toBe(2);
    expect(remainingSeconds({ ...turn, endsAt: NOW - 1 }, NOW)).toBe(0); // past
    expect(remainingSeconds(turn, NOW + 10_000)).toBe(0);
  });
});