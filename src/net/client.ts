/**
 * RoomClient — the single network read/write adapter for a room.
 *
 * All persistence funnels through {@link RoomClient.dispatch}, which applies
 * the (idempotent, total) core reducer and writes the resulting state with one
 * `update()` multi-location call. Because both the reducer and the write are
 * idempotent, out-of-order / duplicate network events are safe.
 */
import {
  ref,
  update,
  set,
  get,
  onValue,
  runTransaction,
  onDisconnect,
  serverTimestamp,
  type DataSnapshot,
} from 'firebase/database';
import type { Action, Config, GameState, ReduceCtx, Team } from '../core';
import { reduce } from '../core';
import type { DeckLang } from '../data/decks';
import { getDb } from './firebase';
import { fromRTDB, toRTDB, teamIds, roomMeta, type RoomMeta } from './serialize';

export interface RoomPayload {
  state: GameState;
  meta: RoomMeta;
}

const VALID_CODE = /^[A-Z0-9]{4,6}$/;

/** Normalizes user input (uppercase, alphanumeric only) before validation. */
export function normalizeCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function isValidCode(code: string): boolean {
  return VALID_CODE.test(code);
}

export class RoomClient {
  private roomRef(code: string) {
    const norm = normalizeCode(code);
    if (!VALID_CODE.test(norm)) throw new Error(`Invalid room code: "${code}"`);
    return ref(getDb(), `rooms/${norm}`);
  }

  /**
   * Creates a room and records the host team. `meta.createdAt` is written with
   * the server clock (`serverTimestamp()`), the anchor used to derive the
   * clock offset. `lang` selects the bundled deck and sets `deckSource`.
   */
  async createRoom(
    code: string,
    hostTeam: Team,
    config: Config,
    lang: DeckLang,
    deckSeed: number,
    customWords?: string[],
  ): Promise<void> {
    const db = getDb();
    const deckSource = customWords ? 'custom' : (`bundled:${lang}` as const);
    const path = normalizeCode(code);
    if (!VALID_CODE.test(path)) throw new Error(`Invalid room code: "${code}"`);

    const payload: Record<string, unknown> = {
      'meta/createdAt': serverTimestamp(),
      'meta/hostUid': hostTeam.id,
      'meta/state': 'lobby',
      'meta/lang': lang,
      'meta/deckSource': deckSource,
      'meta/deckSeed': deckSeed,
      'meta/order': [hostTeam.id],
      config,
      [`teams/${hostTeam.id}/name`]: hostTeam.name,
      [`teams/${hostTeam.id}/color`]: hostTeam.color,
      [`teams/${hostTeam.id}/icon`]: hostTeam.icon,
      [`teams/${hostTeam.id}/pawnPos`]: 0,
      [`teams/${hostTeam.id}/present`]: true,
      [`teams/${hostTeam.id}/joinedAt`]: serverTimestamp(),
      [`teams/${hostTeam.id}/nextTurnStealing`]: false,
    };
    if (customWords) payload.deck = { words: customWords };

    await update(ref(db, `rooms/${path}`), payload);
  }

  /**
   * Joins a room as a team, appending `uid` to the turn `order` via a
   * transaction so concurrent joins never clobber each other.
   */
  async joinRoom(code: string, team: Omit<Team, 'id'> & { id: string }): Promise<void> {
    const db = getDb();
    const path = normalizeCode(code);
    if (!VALID_CODE.test(path)) throw new Error(`Invalid room code: "${code}"`);
    const uid = team.id;

    await update(ref(db, `rooms/${path}`), {
      [`teams/${uid}/name`]: team.name,
      [`teams/${uid}/color`]: team.color,
      [`teams/${uid}/icon`]: team.icon,
      [`teams/${uid}/pawnPos`]: 0,
      [`teams/${uid}/present`]: true,
      [`teams/${uid}/joinedAt`]: serverTimestamp(),
      [`teams/${uid}/nextTurnStealing`]: false,
    });

    const orderRef = ref(db, `rooms/${path}/meta/order`);
    await runTransaction(orderRef, (current: unknown) => {
      const arr = Array.isArray(current) ? [...current] : [];
      if (!arr.includes(uid)) arr.push(uid);
      return arr;
    });
  }

  /** Marks a team absent and removes it from the turn order if present. */
  async leaveRoom(code: string, uid: string): Promise<void> {
    const db = getDb();
    const path = normalizeCode(code);
    if (!VALID_CODE.test(path)) throw new Error(`Invalid room code: "${code}"`);
    await set(ref(db, `rooms/${path}/teams/${uid}/present`), false);
    const orderRef = ref(db, `rooms/${path}/meta/order`);
    await runTransaction(orderRef, (current: unknown) => {
      const arr = Array.isArray(current) ? [...current] : [];
      const idx = arr.indexOf(uid);
      if (idx >= 0) arr.splice(idx, 1);
      return arr;
    });
  }

  /** Marks presence on demand; the disconnect hook mirrors it to false. */
  async setPresence(code: string, uid: string, present: boolean): Promise<void> {
    const p = ref(getDb(), `rooms/${normalizeCode(code)}/teams/${uid}/present`);
    await set(p, present);
    if (present) onDisconnect(p).set(false);
  }

  /** Arm presence/disconnect for a freshly-joined team. */
  async armPresence(code: string, uid: string): Promise<void> {
    await this.setPresence(code, uid, true);
  }

  /**
   * Subscribes to a room, feeding the parsed `GameState` to `cb` (initial fire
   * plus each change). Returns an unsubscribe function.
   */
  subscribe(code: string, cb: (state: GameState) => void): () => void {
    const off = onValue(this.roomRef(code), (snap: DataSnapshot) => cb(fromRTDB(snap.val())));
    return () => off();
  }

  /**
   * Subscription variant used by the store: in addition to the `GameState` it
   * surfaces the RTDB-only room metadata needed for deck derivation and clock
   * skew (deckSource, custom words, createdAt, lang).
   */
  subscribeDetailed(code: string, cb: (payload: RoomPayload) => void): () => void {
    const off = onValue(this.roomRef(code), (snap: DataSnapshot) => {
      const val = snap.val();
      cb({ state: fromRTDB(val), meta: roomMeta(val) });
    });
    return () => off();
  }

  /**
   * Subscribes to the RTDB server-clock offset so the store can render the
   * countdown against a common server-clock reference regardless of each
   * device's local clock. RTDB exposes `.info/serverTimeOffset`
   * (= serverNow - clientNow); we deliver `offset = clientNow - serverNow` so
   * `adjustedNow = Date.now() - offset` equals the server time.
   */
  subscribeServerClock(cb: (offsetMs: number) => void): () => void {
    const db = getDb();
    const clockRef = ref(db, '.info/serverTimeOffset');
    const off = onValue(clockRef, (snap) => {
      const v = snap.val();
      if (typeof v === 'number') cb(-v);
    });
    return () => off();
  }

  /**
   * Single write path. Computes `next = reduce(state, action, ctx)`. If the
   * action is a no-op (reducer returns the same reference) NOTHING is written.
   * Otherwise the resulting state is applied via one atomic `update()`.
   * Teams that vanished (e.g. `leaveTeam`) are deleted as `teams/{id}: null`.
   */
  async dispatch(code: string, state: GameState, action: Action, ctx: ReduceCtx): Promise<void> {
    const next = reduce(state, action, ctx);
    if (next === state) return; // invalid / no-op action — nothing to persist

    const payload = toRTDB(next);
    for (const id of teamIds(state)) {
      if (!next.teams[id]) payload[`teams/${id}`] = null; // delete departed team
    }
    await update(this.roomRef(code), payload);
  }

  /** One-shot read of the full room value (null if the room does not exist). */
  async getRoom(code: string): Promise<unknown> {
    const snap = await get(this.roomRef(code));
    return snap.val();
  }
}