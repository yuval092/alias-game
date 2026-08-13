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
import { setupPresence } from './presence';
import {
  fromRTDB,
  toRTDB,
  diffPayload,
  roomMeta,
  validateRoomSnapshot,
  type RoomMeta,
} from './serialize';

export interface RoomPayload {
  state: GameState;
  meta: RoomMeta;
}

const VALID_CODE = /^[A-Z0-9]{4,6}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Normalizes user input (uppercase, alphanumeric only) before validation. */
export function normalizeCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function isValidCode(code: string): boolean {
  return VALID_CODE.test(code);
}

export class RoomClient {
  private serverClockResolved = false;
  private serverClockWaiters: (() => void)[] = [];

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
  ): Promise<void> {
    const db = getDb();
    const deckSource = `bundled:${lang}` as const;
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

    // Reducer-gating guards: don't let a direct write create a hostless phantom
    // room, start a 5-team game, or sneak a team in mid-game. (The security
    // rules are the authoritative enforcement; this is defence-in-depth.)
    const existing = await this.getRoom(path);
    if (existing == null || !isRecord(existing)) {
      throw new Error(`Room "${path}" does not exist`);
    }
    const meta = isRecord(existing.meta) ? existing.meta : {};
    if (meta.state !== undefined && meta.state !== 'lobby') {
      throw new Error(`Room "${path}" is not accepting teams`);
    }
    const cfg = isRecord(existing.config) ? existing.config : {};
    const maxTeams = typeof cfg.maxTeams === 'number' ? cfg.maxTeams : 4;
    const presentCount = isRecord(existing.teams)
      ? Object.keys(existing.teams).filter((id) => /^[A-Za-z0-9_-]+$/.test(id)).length
      : 0;
    if (presentCount >= maxTeams) {
      throw new Error(`Room "${path}" is full`);
    }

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

  /**
   * Deletes the entire room (`rooms/{code}` set to null) — the room-lifecycle
   * counterpart to {@link createRoom}. RTDB rules restrict the delete to the
   * room's HOST (`auth.uid === rooms/$code/meta/hostUid`), so a non-host call is
   * denied server-side and a full-room cleanup can't be triggered by a stranger.
   * Deleting an already-deleted (or never-created) room is a harmless no-op,
   * which keeps repeated/concurrent calls race-safe and idempotent. `uid` is the
   * caller's uid, passed so the host-only intent is explicit at the call site.
   */
  async deleteRoom(code: string, uid: string): Promise<void> {
    const path = normalizeCode(code);
    if (!VALID_CODE.test(path)) throw new Error(`Invalid room code: "${code}"`);
    if (uid == null) return;
    await set(ref(getDb(), `rooms/${path}`), null);
  }

  /** Marks presence on demand; the disconnect hook mirrors it to false. */
  async setPresence(code: string, uid: string, present: boolean): Promise<void> {
    const p = ref(getDb(), `rooms/${normalizeCode(code)}/teams/${uid}/present`);
    await set(p, present);
    if (present) onDisconnect(p).set(false);
  }

  /**
   * Reconnecting presence (see {@link setupPresence}): listens to
   * `.info/connected` so a team's `present` flag recovers after a brief
   * disconnect, and the returned cleanup writes `present:false` on
   * back-navigation / unmount. Returns an unsubscribe.
   */
  subscribePresence(code: string, uid: string): () => void {
    return setupPresence(`rooms/${normalizeCode(code)}`, uid);
  }

  /** Arm presence/disconnect for a freshly-joined team. */
  async armPresence(code: string, uid: string): Promise<void> {
    await this.setPresence(code, uid, true);
    // Keep presence alive across reconnects. (Room.tsx currently ignores the
    // cleanup; call `subscribePresence` and dispose it there for full
    // back-navigation coverage.)
    this.subscribePresence(code, uid);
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
      // Wire-level validation; a malformed snapshot is logged and still coerced
      // defensively (`fromRTDB` never throws).
      if (val != null && !validateRoomSnapshot(val)) {
        console.warn('[alias] room snapshot failed wire validation; coercing defensively', val);
      }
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
      if (typeof v === 'number') {
        cb(-v);
        if (!this.serverClockResolved) {
          this.serverClockResolved = true;
          for (const w of this.serverClockWaiters.splice(0)) w();
        }
      }
    });
    return () => off();
  }

  /**
   * Resolves once the server-clock offset has been received, or after
   * `timeoutMs` (so an offline client doesn't hang forever). Used to avoid
   * writing the first turn's deadline against a still-unsynced local clock.
   */
  waitForServerClock(timeoutMs = 2500): Promise<void> {
    if (this.serverClockResolved) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.serverClockWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /**
   * Single write path. Computes `next = reduce(state, action, ctx)`. If the
   * action is a no-op (reducer returns the same reference) NOTHING is written.
   * Otherwise only the paths that actually changed are written (via
   * {@link diffPayload}), never `meta/*` or `config` when unchanged — so a
   * non-host scoring action never touches the host-only config/meta paths, and
   * concurrent writers clobber fewer fields.
   */
  async dispatch(code: string, state: GameState, action: Action, ctx: ReduceCtx): Promise<void> {
    const next = reduce(state, action, ctx);
    if (next === state) return; // invalid / no-op action — nothing to persist

    // Deadline-setting turns must not be baked on an unsynced local clock; wait
    // for the server-clock sentinel (resolves within ~1s on connect) — the
    // store is the authoritative fix for re-computing `now`, this clamps the
    // rare pre-sync window.
    if ((action.type === 'startGame' || action.type === 'advanceTurn') && !this.serverClockResolved) {
      await this.waitForServerClock(2500);
    }

    const payload = diffPayload(toRTDB(state), toRTDB(next));

    // A game-ending write flips `meta/state` to 'ended' in the SAME update
    // that lands the winner's pawn on the last cell. The DB rules evaluate
    // each path of an update independently (sibling writes are not visible to
    // each other), so the winning team can only set 'ended' once its pawnPos
    // is persisted at boardSize. Split the write: commit the gameOver diff
    // first (every path in it is authorized for the active team), then flip
    // the coarse state flag. The second write is best-effort — `game.phase`
    // is already gameOver, which closes the room to joiners regardless.
    if (payload['meta/state'] === 'ended') {
      const rest = { ...payload } as Record<string, unknown>;
      delete rest['meta/state'];
      await update(this.roomRef(code), rest);
      try {
        await update(this.roomRef(code), { 'meta/state': 'ended' });
      } catch (e) {
        console.warn('[alias] gameOver meta/state flip failed (non-fatal)', e);
      }
      return;
    }

    await update(this.roomRef(code), payload);
  }

  /** One-shot read of the full room value (null if the room does not exist). */
  async getRoom(code: string): Promise<unknown> {
    const snap = await get(this.roomRef(code));
    return snap.val();
  }
}