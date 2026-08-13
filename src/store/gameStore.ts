/**
 * React store wrapping the pure core reducer + the networked `RoomClient`.
 *
 * A `GameStore` holds the current `GameState` (fed by the room subscription),
 * the locally-shuffled word `deck` (derived once from the room's words and the
 * `deckSeed`), the acting team uid, and the room code. `dispatch` applies the
 * core reducer locally (optimistic) and funnels the action into the single
 * network write path. Invalid actions are cheap factory-logic: the reducer is
 * total and returns the same reference, so nothing is written and nothing
 * renders.
 *
 * Clock skew: every client reads the server time offset once and adjusts its
 * `now` to a common server-clock reference, so `turn.endsAt` (written in
 * server-clock time) counts down identically on every phone.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Action, GameState, ReduceCtx, Team } from '../core';
import { initialState, reduce, shuffleDeck } from '../core';
import type { DeckLang } from '../data/decks';
import { getDeckWords } from '../data/decks';
import type { DeckSource, RoomMeta } from '../net/serialize';
import { RoomClient } from '../net/client';

export interface GameStoreSnapshot {
  state: GameState;
  deck: string[];
  myUid: string;
  lang: DeckLang;
  roomCode: string;
  /** uid of the room creator (host), surfaced so the lobby can gate host-only UI. */
  hostUid: string;
  /** Last dispatch-level error (e.g. a rejected network write), or null. */
  error: string | null;
}

/** Minimal client surface the store depends on (so tests inject a fake). */
export interface RoomClientLike {
  subscribeDetailed(
    code: string,
    cb: (payload: { state: GameState; meta: RoomMeta }) => void,
  ): () => void;
  dispatch(code: string, state: GameState, action: Action, ctx: ReduceCtx): Promise<void>;
  joinRoom(code: string, team: Team): Promise<void>;
  createRoom(
    code: string,
    hostTeam: Team,
    config: GameState['config'],
    lang: DeckLang,
    deckSeed: number,
    customWords?: string[],
  ): Promise<void>;
  leaveRoom(code: string, uid: string): Promise<void>;
  subscribeServerClock?: (cb: (offsetMs: number) => void) => () => void;
}

export interface GameStoreOptions {
  client: RoomClientLike;
  roomCode: string;
  lang: DeckLang;
  myUid: string;
  /** Injectable "now" for deterministic tests; defaults to adjusted wall clock. */
  now?: () => number;
  /** Injectable initial clock offset; `now = Date.now() - offset`, so setting
   * `offset = clientNow - serverNow` makes `now` the server clock. Normally 0. */
  offset?: number;
}

export class GameStore {
  private readonly client: RoomClientLike;
  private readonly roomCode: string;
  private readonly myUid: string;
  private lang: DeckLang;
  private readonly nowFn: () => number;

  private clockOffset: number;
  private state: GameState;
  private meta: RoomMeta;
  private errorMsg: string | null = null;
  /** Monotonic snapshot counter; incremented on every `onRoom`. Used to decide
   * whether an optimistic write's rejection may still roll back. */
  private version = 0;

  /** Unshuffled source words + the current shuffled deck/derivation key. */
  private sourceWords: string[];
  private deck: string[];
  private deckKey = '';

  private snapshot: GameStoreSnapshot;
  private readonly listeners = new Set<() => void>();
  private unsubRoom?: () => void;
  private unsubClock?: () => void;
  private disposed = false;

  constructor(opts: GameStoreOptions) {
    this.client = opts.client;
    this.roomCode = opts.roomCode;
    this.myUid = opts.myUid;
    this.lang = opts.lang;
    this.clockOffset = opts.offset ?? 0;
    this.nowFn = opts.now ?? (() => Date.now() - this.clockOffset);

    this.sourceWords = getDeckWords(this.lang);
    this.deck = [];
    this.state = initialState();
    this.meta = {
      lang: this.lang,
      deckSource: (`bundled:${this.lang}` as DeckSource),
      deckWords: [],
      createdAt: 0,
      hostUid: '',
    };
    this.snapshot = this.makeSnapshot();

    // Clock-skew: subscribe to the RTDB serverTimeOffset (offset = serverNow - clientNow).
    if (this.client.subscribeServerClock) {
      this.unsubClock = this.client.subscribeServerClock((offsetMs) => {
        this.clockOffset = offsetMs;
      });
    }

    this.unsubRoom = this.client.subscribeDetailed(this.roomCode, (payload) => {
      this.onRoom(payload);
    });
  }

  getRoomCode(): string {
    return this.roomCode;
  }

  getMyUid(): string {
    return this.myUid;
  }

  /** Adjusted server-clock "now" used by the reducer + the countdown hook. */
  now(): number {
    return this.nowFn();
  }

  private makeSnapshot(): GameStoreSnapshot {
    return {
      state: this.state,
      deck: this.deck,
      myUid: this.myUid,
      lang: this.lang,
      roomCode: this.roomCode,
      hostUid: this.meta.hostUid ?? '',
      error: this.errorMsg,
    };
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private recomputeDeck(seed: number): void {
    const wordsKey = this.meta.deckSource === 'custom' ? this.sourceWords.length : this.meta.lang;
    const key = `${this.meta.deckSource}|${wordsKey}#${seed}`;
    if (key === this.deckKey) return; // same source + seed → deck already correct
    this.deck = shuffleDeck(this.sourceWords, seed);
    this.deckKey = key;
  }

  private onRoom(payload: { state: GameState; meta: RoomMeta }): void {
    this.version++;
    // A reconciling server snapshot is proof the last dispatch landed (or at
    // least that the room moved on) — clear any dispatch-level error banner.
    this.errorMsg = null;
    this.state = payload.state;
    this.meta = payload.meta;
    this.lang = payload.meta.lang;
    // Refresh the unshuffled source words (bundled or custom).
    if (payload.meta.deckSource === 'custom') {
      this.sourceWords = payload.meta.deckWords.length
        ? payload.meta.deckWords
        : getDeckWords(payload.meta.lang);
    } else {
      this.sourceWords = getDeckWords(payload.meta.lang);
    }
    this.recomputeDeck(this.state.deckSeed);
    this.snapshot = this.makeSnapshot();
    this.emit();
  }

  /**
   * Applies an action. Computes `next = reduce(state, action, ctx)`. If the
   * action is a no-op (same reference) NOTHING is written and the UI is
   * untouched. Otherwise the reducer's result is applied locally (optimistic)
   * and the network write path is fired with the PRE-action state.
   *
   * `startGame` carries a fresh `deckSeed`, so we pre-shuffle the deck to that
   * seed before reducing — otherwise the reducer would build the first word
   * with the stale deck.
   */
  dispatch(action: Action): Promise<void> {
    if (action.type === 'startGame') this.recomputeDeck(action.deckSeed);
    const ctx: ReduceCtx = { now: this.now(), deck: this.deck };
    const next = reduce(this.state, action, ctx);
    if (next === this.state) return Promise.resolve(); // invalid / no-op — no write

    const prev = this.state;
    const versionAtDispatch = this.version;
    this.state = next;
    this.recomputeDeck(this.state.deckSeed);
    this.errorMsg = null;
    this.snapshot = this.makeSnapshot();
    this.emit();

    // Optimistic apply, then persist. If the write is rejected (rules, network,
    // token expiry) the local state is rolled back so this phone doesn't keep
    // playing a phantom state that diverges from the room, and the error is
    // surfaced to the UI via the snapshot.
    return this.client.dispatch(this.roomCode, prev, action, ctx).catch((err: unknown) => {
      // Roll back ONLY if no remote snapshot arrived while this write was in
      // flight. If `onRoom` fired (this.version advanced), the room already
      // reconciled to newer state — rolling back to `prev` would clobber it and
      // strand this phone on stale state forever (no further snapshot for that
      // path). Keep the latest snapshot in that case.
      if (this.version === versionAtDispatch) {
        this.state = prev;
        this.recomputeDeck(prev.deckSeed);
      }
      this.errorMsg = err instanceof Error ? err.message : String(err);
      this.snapshot = this.makeSnapshot();
      this.emit();
      throw err; // let the caller observe the failure too
    });
  }

  /** Subscribes to snapshot changes. Returns an unsubscribe function. */
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): GameStoreSnapshot => {
    return this.snapshot;
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubRoom?.();
    this.unsubClock?.();
    this.listeners.clear();
  }
}

/**
 * Seconds remaining on the current turn's countdown clock, given an adjusted
 * `now` in server-clock time. 0 when there is no turn / the deadline passed.
 */
export function remainingSeconds(turn: GameState['turn'], now: number): number {
  if (!turn || turn.endsAt == null) return 0;
  return Math.max(0, Math.ceil((turn.endsAt - now) / 1000));
}

// --- Module singleton (used by the React hooks / app). ---------------------

let singleton: GameStore | null = null;

/** Creates (or the first time, onCreate)* the app-wide store. */
export function initGameStore(
  opts: Omit<GameStoreOptions, 'client'> & { client?: RoomClientLike },
): GameStore {
  const client = opts.client ?? new RoomClient();
  if (singleton) {
    singleton.dispose();
  }
  singleton = new GameStore({ ...opts, client });
  return singleton;
}

export function getGameStore(): GameStore {
  if (!singleton) throw new Error('game store not initialized — call initGameStore first');
  return singleton;
}

/** React hook returning the snapshot plus a bound `dispatch`. */
export function useGame(): GameStoreSnapshot & { dispatch: (a: Action) => Promise<void> } {
  const store = getGameStore();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const dispatch = useCallback((a: Action) => store.dispatch(a), [store]);
  return useMemo(() => ({ ...snapshot, dispatch }), [snapshot, dispatch]);
}

/**
 * React hook that ticks a local 1s countdown and returns whole seconds left on
 * the current turn's absolute server deadline (0 when none/past). Re-renders on
 * both each tick and every state change (turn swap, etc.).
 */
export function useRemainingSeconds(): number {
  const store = getGameStore();
  // Re-render whenever the turn changes.
  useSyncExternalStore(store.subscribe, () => store.getSnapshot().state);
  const [tickNow, setTickNow] = useState(() => store.now());
  const snapshot = store.getSnapshot();
  const phase = snapshot.state.phase;
  const turn = snapshot.state.turn;
  // Only tick while a turn has a live deadline (explain phase); stop in lobby,
  // result, timeoutSteal and gameOver so the 1 Hz timer isn't running forever.
  const ticking = phase === 'explain' && !!turn && turn.endsAt != null;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setTickNow(store.now()), 1000);
    return () => clearInterval(id);
  }, [store, ticking]);
  return remainingSeconds(store.getSnapshot().state.turn, tickNow);
}