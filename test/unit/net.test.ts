import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { GameState, ReduceCtx, Team, TeamColor } from '../../src/core';
import { initialState, reduce } from '../../src/core';
import { RoomClient } from '../../src/net/client';
import { GameStore } from '../../src/store/gameStore';
import type { RoomClientLike } from '../../src/store/gameStore';
import {
  toRTDB,
  fromRTDB,
  diffPayload,
  validateRoomSnapshot,
  roomMeta,
} from '../../src/net/serialize';
import type { RoomMeta } from '../../src/net/serialize';

// --- Isolated Firebase fakes ------------------------------------------------
// Shared, mutation-friendly state created via `vi.hoisted` so the mock factories
// (which are hoisted to the top of the file) can reference it.
const h = vi.hoisted<{
  writes: Record<string, unknown>;
  snapvals: Map<string, unknown>;
  handlers: Map<string, (s: { val: () => unknown }) => void>;
  disconnectSets: string[];
  db: Record<string, never>;
  lastTransaction: { path: string; result: unknown } | null;
}>(() => {
  const writes: Record<string, unknown> = {};
  const snapvals = new Map<string, unknown>();
  const handlers = new Map<string, (s: { val: () => unknown }) => void>();
  const disconnectSets: string[] = [];
  const db: Record<string, never> = {};
  // Last successful runTransaction result ({path, result}); seeded by the mock.
  let lastTransaction: { path: string; result: unknown } | null = null;
  return { writes, snapvals, handlers, disconnectSets, db, lastTransaction };
});

vi.mock('firebase/database', () => ({
  ref: (_d: unknown, path: string) => ({ path }),
  set: vi.fn(async (r: { path: string }, v: unknown) => {
    h.writes[r.path] = v;
  }),
  update: vi.fn(async (r: { path: string }, payload: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(payload)) h.writes[`${r.path}/${k}`] = v;
  }),
  get: vi.fn(async (r: { path: string }) => ({ val: () => h.snapvals.get(r.path) ?? null })),
  runTransaction: vi.fn(async (r: { path: string }, txf: (cur: unknown) => unknown) => {
    const current = h.snapvals.get(r.path) ?? null;
    const result = typeof txf === 'function' ? txf(current) : undefined;
    if (result !== undefined) {
      // Commit the transaction result to the fake DB so later reads (including
      // a subsequent transaction on the same path) observe it.
      h.snapvals.set(r.path, result);
      h.lastTransaction = { path: r.path, result };
    }
  }),
  serverTimestamp: vi.fn(() => 123456),
  onDisconnect: vi.fn((r: { path: string }) => ({
    set: vi.fn(async (v: unknown) => {
      h.disconnectSets.push(`${r.path}=${v}`);
    }),
  })),
  onValue: vi.fn((r: { path: string }, cb: (s: { val: () => unknown }) => void) => {
    h.handlers.set(r.path, cb);
    return () => h.handlers.delete(r.path);
  }),
}));

vi.mock('../../src/net/firebase', () => ({ getDb: () => h.db }));

beforeEach(() => {
  Object.keys(h.writes).forEach((k) => delete h.writes[k]);
  h.snapvals.clear();
  h.handlers.clear();
  h.disconnectSets.length = 0;
  h.lastTransaction = null;
});

// --- helpers ----------------------------------------------------------------

function mkTeam(id: string, color: TeamColor = 'orange'): Team {
  return { id, name: id, color, icon: 'star', pawnPos: 0, present: true, nextTurnStealing: false };
}

const DECK = Array.from({ length: 16 }, (_, i) => `w${i}`);
const ctx = (now = 1_000_000): ReduceCtx => ({ now, deck: DECK });

/** A two-team game that has already started (phase 'explain', team 'a' active). */
function twoTeamExplain(): GameState {
  let s = initialState();
  s = reduce(s, { type: 'joinTeam', team: mkTeam('a') }, ctx());
  s = reduce(s, { type: 'joinTeam', team: mkTeam('b', 'blue') }, ctx());
  s = reduce(s, { type: 'startGame', deckSeed: 7 }, ctx());
  return s;
}

/** Reconstructs the nested RTDB shape an `update()` of dotted paths produces. */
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

// --- diffPayload (H6 / C1 client half) --------------------------------------

describe('diffPayload', () => {
  it('emits only the paths that changed, omitting unchanged config/meta', () => {
    const state = twoTeamExplain();
    const next = reduce(state, { type: 'wordCorrect' }, ctx());
    const payload = diffPayload(toRTDB(state), toRTDB(next));

    // A scoring action must never touch host-only config/meta paths.
    expect(payload.config).toBeUndefined();
    expect(payload['meta/state']).toBeUndefined();
    expect(payload['meta/order']).toBeUndefined();
    expect(payload['meta/deckSeed']).toBeUndefined();
    // ...and it writes only the turn FIELDS that actually changed (H-7):
    // the incremented counter and the advanced word/card.
    expect(payload['turn/correct']).toBe(1);
    expect(payload['turn/cardIndex']).toBe(1);
    expect(payload['turn/currentWord']).toBeDefined();
    // ...never the whole turn node, and never the unchanged fields.
    expect(payload.turn).toBeUndefined();
    expect(payload['turn/teamId']).toBeUndefined();
    expect(payload['turn/endsAt']).toBeUndefined();
    expect(payload['turn/type']).toBeUndefined();
  });

  it('serializes the turn field-wise so unchanged turn fields stay out of the payload', () => {
    const state = twoTeamExplain();
    // wordSkip advances the word/card just like wordCorrect.
    const next = reduce(state, { type: 'wordSkip' }, ctx());
    const payload = diffPayload(toRTDB(state), toRTDB(next));
    expect(payload['turn/skips']).toBe(1);
    expect(payload['turn/teamId']).toBeUndefined();
    expect(payload['turn/endsAt']).toBeUndefined();
  });

  it('emits turn:null (whole-node delete) when the turn disappears', () => {
    const state = twoTeamExplain();
    const ended = reduce(state, { type: 'endGame' }, ctx());
    expect(ended.turn).toBeNull();
    const payload = diffPayload(toRTDB(state), toRTDB(ended));
    expect(payload.turn).toBeNull();
    // A no-op between two turn-less states must not emit anything.
    const again = diffPayload(toRTDB(ended), toRTDB(ended));
    expect(again.turn).toBeUndefined();
  });

  it('emits nulls for removed turn awards so stale awards do not leak', () => {
    // Turn A with awards for team 'x', next turn has a fresh empty awards map.
    const withAwards = reduce(twoTeamExplain(), { type: 'wordCorrect' }, ctx());
    const turnWithAwards = withAwards.turn
      ? { ...withAwards, turn: { ...withAwards.turn, awards: { x: 2 } } }
      : withAwards;
    const turnWithout = { ...turnWithAwards, turn: { ...turnWithAwards.turn!, awards: {} } };
    const payload = diffPayload(toRTDB(turnWithAwards), toRTDB(turnWithout));
    expect(payload['turn/awards/x']).toBeNull();
    expect(payload['turn/awards']).toBeUndefined();
  });

  it('writes config only when it actually changes', () => {
    // setConfig is a lobby-phase action, so build from the lobby state.
    const state = initialState();
    const changed = reduce(state, { type: 'setConfig', config: { timerSec: 90 } }, ctx());
    const payload = diffPayload(toRTDB(state), toRTDB(changed));
    expect((payload.config as { timerSec?: number }).timerSec).toBe(90);
  });

  it('emits a departed team as a null deletion', () => {
    // leaveTeam is a lobby-phase action, so build the lobby state directly.
    let s = initialState();
    s = reduce(s, { type: 'joinTeam', team: mkTeam('a') }, ctx());
    s = reduce(s, { type: 'joinTeam', team: mkTeam('b', 'blue') }, ctx());
    const left = reduce(s, { type: 'leaveTeam', teamId: 'a' }, ctx());
    const payload = diffPayload(toRTDB(s), toRTDB(left));
    expect(payload['teams/a']).toBeNull();
    // The remaining team is unchanged, so it must not be rewritten.
    expect(payload['teams/b/name']).toBeUndefined();
  });
});

// --- RoomClient dispatch (H6) -----------------------------------------------

describe('RoomClient.dispatch', () => {
  it('writes only changed paths for a non-host scoring action', async () => {
    const client = new RoomClient();
    const state = twoTeamExplain();
    await client.dispatch('CODE', state, { type: 'wordCorrect' }, ctx());

    // Field-wise turn writes (H-7): only the changed turn fields are persisted,
    // never the whole node or host-only config/meta paths.
    expect(h.writes['rooms/CODE/turn/correct']).toBe(1);
    expect(h.writes['rooms/CODE/turn/cardIndex']).toBe(1);
    expect(h.writes['rooms/CODE/turn']).toBeUndefined();
    expect(h.writes['rooms/CODE/turn/endsAt']).toBeUndefined();
    expect(h.writes['rooms/CODE/config']).toBeUndefined();
    expect(h.writes['rooms/CODE/meta/state']).toBeUndefined();
    expect(h.writes['rooms/CODE/meta/order']).toBeUndefined();
    expect(h.writes['rooms/CODE/meta/deckSeed']).toBeUndefined();
  });

  it('writes nothing for a no-op action', async () => {
    const client = new RoomClient();
    // wordCorrect in a lobby is invalid-in-context -> reducer returns the same
    // reference -> nothing is written.
    const lobby = initialState();
    await client.dispatch('CODE', lobby, { type: 'wordCorrect' }, ctx());
    expect(Object.keys(h.writes)).toHaveLength(0);
  });

  it('recomputes the turn deadline against the server clock once it resolves (M-2)', async () => {
    const client = new RoomClient();
    client.subscribeServerClock(() => {});
    const clockCb = h.handlers.get('.info/serverTimeOffset');
    expect(clockCb).toBeDefined();
    // This device's clock is ~10 minutes behind the server.
    clockCb!({ val: () => 600_000 });

    let s = initialState();
    s = reduce(s, { type: 'joinTeam', team: mkTeam('a') }, ctx());
    s = reduce(s, { type: 'joinTeam', team: mkTeam('b', 'blue') }, ctx());
    const unsyncedNow = Date.now();
    await client.dispatch('CODE', s, { type: 'startGame', deckSeed: 9 }, { now: unsyncedNow, deck: DECK });

    const endsAt = h.writes['rooms/CODE/turn/endsAt'] as number;
    expect(typeof endsAt).toBe('number');
    // The deadline is baked on the ~10-min-ahead server clock, not the local one,
    // so a skewed device does not write a wrong deadline.
    expect(endsAt).toBeGreaterThan(Date.now() + 600_000);
  });
});

// --- RoomClient.joinRoom guards (M1) ----------------------------------------

describe('RoomClient.joinRoom guards', () => {
  it('rejects a join to a room that does not exist', async () => {
    const client = new RoomClient();
    await expect(client.joinRoom('CODE', mkTeam('a'))).rejects.toThrow();
    expect(Object.keys(h.writes)).toHaveLength(0);
  });

  it('rejects a join when the room is full (atomic, in-transaction check)', async () => {
    h.snapvals.set('rooms/CODE', { meta: { state: 'lobby' }, config: { maxTeams: 1 }, teams: {} });
    h.snapvals.set('rooms/CODE/teams', { occupied: { present: true } });
    const client = new RoomClient();
    await expect(client.joinRoom('CODE', mkTeam('a'))).rejects.toThrow(/full/);
    // The joiner must NOT have been appended.
    expect(h.lastTransaction).toBeNull();
  });

  it('rejects a mid-game join', async () => {
    h.snapvals.set('rooms/CODE', { meta: { state: 'playing' }, config: { maxTeams: 4 }, teams: {} });
    const client = new RoomClient();
    await expect(client.joinRoom('CODE', mkTeam('a'))).rejects.toThrow();
  });

  it('accepts a join to an open lobby (self-append inside the transaction)', async () => {
    h.snapvals.set('rooms/CODE', { meta: { state: 'lobby' }, config: { maxTeams: 4 }, teams: {} });
    h.snapvals.set('rooms/CODE/teams', {});
    const client = new RoomClient();
    await client.joinRoom('CODE', mkTeam('a'));
    const teams = h.snapvals.get('rooms/CODE/teams') as Record<string, { name: string; present: boolean }>;
    expect(teams['a'].name).toBe('a');
    expect(teams['a'].present).toBe(true);
  });

  it('does not count departed (present:false) teams against capacity (H-8)', async () => {
    h.snapvals.set('rooms/CODE', { meta: { state: 'lobby' }, config: { maxTeams: 1 }, teams: {} });
    // One immortal-but-absent team node: must not block a new joiner.
    h.snapvals.set('rooms/CODE/teams', { ghost: { present: false } });
    const client = new RoomClient();
    await client.joinRoom('CODE', mkTeam('a'));
    const teams = h.snapvals.get('rooms/CODE/teams') as Record<string, unknown>;
    expect(teams['a']).toBeDefined();
  });

  it('lets a present team rejoin without double-counting against capacity', async () => {
    h.snapvals.set('rooms/CODE', { meta: { state: 'lobby' }, config: { maxTeams: 1 }, teams: {} });
    h.snapvals.set('rooms/CODE/teams', { a: { present: true, name: 'a' } });
    const client = new RoomClient();
    // The transaction commits, so a rejoin sees the appended team and its own
    // present:true node is not double-counted.
    await client.joinRoom('CODE', mkTeam('a'));
    expect(h.lastTransaction).not.toBeNull();
  });
});

// --- reconnecting presence (H5) ---------------------------------------------

describe('RoomClient.subscribePresence / setupPresence', () => {
  it('marks present, re-arms on reconnect, and writes absent on cleanup', () => {
    const client = new RoomClient();
    const cleanup = client.subscribePresence('CODE', 'a');
    const presentPath = 'rooms/CODE/teams/a/present';
    const cb = h.handlers.get('.info/connected');

    expect(cb).toBeDefined();

    // Connected: present true + disconnect hook armed.
    cb!({ val: () => true });
    expect(h.writes[presentPath]).toBe(true);
    expect(h.disconnectSets).toContain(`${presentPath}=false`);

    // Brief drop -> absent; reconnect -> present again (re-armed).
    cb!({ val: () => false });
    expect(h.writes[presentPath]).toBe(false);
    cb!({ val: () => true });
    expect(h.writes[presentPath]).toBe(true);

    // Back-navigation / unmount: cleanup writes absent and unsubscribes.
    cleanup();
    expect(h.writes[presentPath]).toBe(false);
    expect(h.handlers.has('.info/connected')).toBe(false);
  });
});

// --- serialize defensive branches (L13) + zero-delta moved (L3) + Zod (L5) --

describe('serialize identity + validation', () => {
  it('preserves zero-delta entries in lastResult.moved (round-trip identity)', () => {
    const state: GameState = { ...twoTeamExplain(), lastResult: { moved: { a: 0, b: 2 } } };
    const rt = fromRTDB(unflatten(toRTDB(state)));
    expect(rt.lastResult).toEqual({ moved: { a: 0, b: 2 } });
  });

  it('defensively clamps malformed nested values instead of throwing', () => {
    const s = fromRTDB({ turn: 5, config: { boardSize: -3, timerSec: 'nope' }, game: { lastResult: { moved: 'x' } } });
    expect(s.turn).toBeNull();
    expect(s.config.boardSize).toBe(0);
    expect(s.config.timerSec).toBe(60);
    expect(s.lastResult).toEqual({ moved: {} });
  });

  it('caps boardSize on the high side to prevent OOM (M-8)', () => {
    // A corrupt / malicious snapshot must not reach Board.tsx's Array.from size.
    expect(fromRTDB({ config: { boardSize: 1e8 } }).config.boardSize).toBe(200);
    expect(fromRTDB({ config: { boardSize: 1.5e9 } }).config.boardSize).toBe(200);
    // In-range values pass through unchanged.
    expect(fromRTDB({ config: { boardSize: 45 } }).config.boardSize).toBe(45);
  });

  it('validateRoomSnapshot accepts partials and rejects gross corruption', () => {
    expect(validateRoomSnapshot({})).toBe(true);
    expect(validateRoomSnapshot({ meta: { state: 'lobby' }, config: {}, teams: {} })).toBe(true);
    expect(validateRoomSnapshot('junk')).toBe(false);
    expect(validateRoomSnapshot({ turn: 'x' })).toBe(false);
    expect(validateRoomSnapshot({ teams: { a: 5 } })).toBe(false);
  });

  it('roomMeta resolves bundled and custom sources', () => {
    expect(roomMeta({ meta: { lang: 'he', deckSource: 'custom' }, deck: { words: ['w1'] } }).deckWords).toEqual(['w1']);
    expect(roomMeta({ meta: { lang: 'en' } }).deckSource).toBe('bundled:en');
  });
});

// --- RoomClient.deleteRoom tombstone (H-1) -----------------------------------

describe('RoomClient.deleteRoom (H-1 tombstone)', () => {
  it('tombstones the room instead of nulling it, keeping identifying meta', async () => {
    const client = new RoomClient();
    await client.deleteRoom('CODE', 'host');

    // NOT a whole-node delete — a still-connected presence write must not be
    // able to re-create a partial ghost room.
    expect(h.writes['rooms/CODE']).toBeUndefined();
    // Terminal state, hostUid (and other identifying meta) intact — no whole-node
    // delete and no undeletable extra meta (rules deny unknown `meta` keys).
    expect(h.writes['rooms/CODE/meta/state']).toBe('ended');
  });

  it('no-ops without a uid', async () => {
    const client = new RoomClient();
    await client.deleteRoom('CODE', undefined as unknown as string);
    expect(Object.keys(h.writes)).toHaveLength(0);
  });
});

// --- GameStore rollback versioning (H-5) ------------------------------------

describe('GameStore rollback versioning', () => {
  function seedStore(): {
    store: GameStore;
    pushRoom: (s: GameState) => void;
  } {
    let cb: ((p: { state: GameState; meta: RoomMeta }) => void) | null = null;
    const dispatch = vi.fn(() => Promise.reject(new Error('denied')));
    const client: RoomClientLike = {
      subscribeDetailed: (_code, c) => {
        cb = c;
        return () => {};
      },
      dispatch,
      joinRoom: async () => {},
      createRoom: async () => {},
      leaveRoom: async () => {},
    };
    const store = new GameStore({ client, roomCode: 'CODE', lang: 'en', myUid: 'me' });
    return {
      store,
      pushRoom: (s: GameState) =>
        cb?.({ state: s, meta: { lang: 'en', deckSource: 'bundled:en', deckWords: [], createdAt: 0, hostUid: '' } }),
    };
  }

  it('rolls back to prev when the write rejects and no snapshot arrived', async () => {
    const { store, pushRoom } = seedStore();
    const lobby = initialState();
    pushRoom(lobby);
    const prev = store.getSnapshot().state;

    const p = store.dispatch({ type: 'joinTeam', team: mkTeam('a') });
    expect(store.getSnapshot().state.teams['a']).toBeDefined(); // optimistic

    await expect(p).rejects.toThrow('denied');
    expect(store.getSnapshot().state).toBe(prev); // rolled back
    expect(store.getSnapshot().error).toBe('denied');
  });

  it('keeps the latest remote snapshot when one arrives while the write is in flight', async () => {
    const { store, pushRoom } = seedStore();
    pushRoom(initialState());
    const newer = reduce(initialState(), { type: 'joinTeam', team: mkTeam('z', 'teal') }, ctx());

    const p = store.dispatch({ type: 'joinTeam', team: mkTeam('a') });
    // A remote snapshot lands before the rejection callback runs.
    pushRoom(newer);

    await expect(p).rejects.toThrow('denied');
    const state = store.getSnapshot().state;
    expect(state.teams['z']).toBeDefined(); // latest kept
    expect(state.teams['a']).toBeUndefined(); // NOT clobbered by rollback to prev
    expect(store.getSnapshot().error).toBe('denied');
  });

  it('clears the error banner on a successful room update', async () => {
    const { store, pushRoom } = seedStore();
    pushRoom(initialState());
    await expect(store.dispatch({ type: 'joinTeam', team: mkTeam('a') })).rejects.toThrow('denied');
    expect(store.getSnapshot().error).toBe('denied');

    pushRoom(initialState()); // reconciling snapshot
    expect(store.getSnapshot().error).toBeNull();
  });
});
