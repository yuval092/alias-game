import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { GameState, ReduceCtx, Team, TeamColor } from '../../src/core';
import { initialState, reduce } from '../../src/core';
import { RoomClient } from '../../src/net/client';
import {
  toRTDB,
  fromRTDB,
  diffPayload,
  validateRoomSnapshot,
  roomMeta,
} from '../../src/net/serialize';

// --- Isolated Firebase fakes ------------------------------------------------
// Shared, mutation-friendly state created via `vi.hoisted` so the mock factories
// (which are hoisted to the top of the file) can reference it.
const h = vi.hoisted(() => {
  const writes: Record<string, unknown> = {};
  const snapvals = new Map<string, unknown>();
  const handlers = new Map<string, (s: { val: () => unknown }) => void>();
  const disconnectSets: string[] = [];
  const db = {};
  return { writes, snapvals, handlers, disconnectSets, db };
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
  runTransaction: vi.fn(),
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
    // ...and it does write the changed turn.
    expect(payload.turn).toBeDefined();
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

    expect(h.writes['rooms/CODE/turn']).toBeDefined();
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
});

// --- RoomClient.joinRoom guards (M1) ----------------------------------------

describe('RoomClient.joinRoom guards', () => {
  it('rejects a join to a room that does not exist', async () => {
    const client = new RoomClient();
    await expect(client.joinRoom('CODE', mkTeam('a'))).rejects.toThrow();
    expect(Object.keys(h.writes)).toHaveLength(0);
  });

  it('rejects a join when the room is full', async () => {
    h.snapvals.set('rooms/CODE', {
      meta: { state: 'lobby' },
      config: { maxTeams: 1 },
      teams: { occupied: {} },
    });
    const client = new RoomClient();
    await expect(client.joinRoom('CODE', mkTeam('a'))).rejects.toThrow();
  });

  it('rejects a mid-game join', async () => {
    h.snapvals.set('rooms/CODE', { meta: { state: 'playing' }, config: { maxTeams: 4 }, teams: {} });
    const client = new RoomClient();
    await expect(client.joinRoom('CODE', mkTeam('a'))).rejects.toThrow();
  });

  it('accepts a join to an open lobby', async () => {
    h.snapvals.set('rooms/CODE', { meta: { state: 'lobby' }, config: { maxTeams: 4 }, teams: {} });
    const client = new RoomClient();
    await client.joinRoom('CODE', mkTeam('a'));
    expect(h.writes['rooms/CODE/teams/a/name']).toBe('a');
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
