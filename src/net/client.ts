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
  /** `clientNow - serverNow` millis, delivered by `subscribeServerClock`. */
  private serverOffsetMs = 0;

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
    // rules are the authoritative enforcement; this is defence-in-depth. The
    // capacity check below is the ATOMIC one — this pre-read is only a fast
    // fail for the common case, not the enforcement.)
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

    // JOIN + CAPACITY as a single atomic transaction. Counting `present:true`
    // members (not every immortal team node) means departed teams never lock
    // the room to new joiners, and two concurrent joiners can't both pass a
    // read-then-write check and append over `maxTeams`. Aborting (throwing)
    // rejects the transaction so the caller surfaces "room is full".
    const teamsRef = ref(db, `rooms/${path}/teams`);
    await runTransaction(teamsRef, (current: unknown) => {
      const teams = isRecord(current) ? { ...current } : {};
      const presentCount = Object.values(teams).filter(
        (t): boolean => isRecord(t) && t.present === true,
      ).length;
      const mine = isRecord(teams[uid]) ? teams[uid] : null;
      const rejoin = mine != null && mine.present === true;
      if (!rejoin && presentCount >= maxTeams) {
        throw new Error(`Room "${path}" is full`);
      }
      teams[uid] = {
        ...(mine ?? {}),
        name: team.name,
        color: team.color,
        icon: team.icon,
        pawnPos: 0,
        present: true,
        joinedAt: serverTimestamp(),
        nextTurnStealing: false,
      };
      return teams;
    });

    const orderRef = ref(db, `rooms/${path}/meta/order`);
    await runTransaction(orderRef, (current: unknown) => {
      const arr = Array.isArray(current) ? [...current] : [];
      if (!arr.includes(uid)) arr.push(uid);
      return arr;
    });
  }

  /** Marks a team absent and, when permitted, removes it from the turn order. */
  async leaveRoom(code: string, uid: string): Promise<void> {
    const db = getDb();
    const path = normalizeCode(code);
    if (!VALID_CODE.test(path)) throw new Error(`Invalid room code: "${code}"`);
    // `present:false` is the authoritative leave signal (capacity / auto-advance
    // key on it), and it's the one write every team is allowed to make.
    await set(ref(db, `rooms/${path}/teams/${uid}/present`), false);
    // Order removal is host-only under the C-2 rules, so a non-host's removal
    // transaction is denied server-side. Make it best-effort: a denied removal
    // leaves the team marked absent (which is what matters); the host owns the
    // order cleanup.
    try {
      const orderRef = ref(db, `rooms/${path}/meta/order`);
      await runTransaction(orderRef, (current: unknown) => {
        const arr = Array.isArray(current) ? [...current] : [];
        const idx = arr.indexOf(uid);
        if (idx >= 0) arr.splice(idx, 1);
        return arr;
      });
    } catch {
      // Non-host leave — order removal denied (host-only). Not fatal.
    }
  }

  /**
   * Tombstones the room instead of deleting it, so a still-connected client's
   * presence write can't re-create a partial, undeletable ghost room after the
   * host ends it. We flip `meta/state` to `'ended'` (terminal) while KEEPING
   * `meta/hostUid` and the other identifying fields, so `rooms/{code}` stays a
   * valid, identifiable node that the rules
   * can still gate on (e.g. `teams/$uid/present` writes) and that won't be
   * "re-created" as a bare `teams` node by a stray presence write.
   *
   * RTDB rules restrict the underlying write to the room's HOST
   * (`auth.uid === rooms/$code/meta/hostUid`, which this preserves), so a
   * non-host call is denied server-side and cleanup can't be triggered by a
   * stranger. Tombstoning an already-ended (or never-created) room is a
   * harmless no-op, so repeated/concurrent calls stay race-safe and idempotent.
   * `uid` is the caller's uid, passed so the host-only intent is explicit at
   * the call site.
   */
  async deleteRoom(code: string, uid: string): Promise<void> {
    const path = normalizeCode(code);
    if (!VALID_CODE.test(path)) throw new Error(`Invalid room code: "${code}"`);
    if (uid == null) return;
    await update(ref(getDb(), `rooms/${path}`), {
      'meta/state': 'ended',
    });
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
        this.serverOffsetMs = -v;
        cb(this.serverOffsetMs);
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
    let next = reduce(state, action, ctx);
    if (next === state) return; // invalid / no-op action — nothing to persist

    // Deadline-setting turns must not be baked on an unsynced local clock. The
    // reducer baked `endsAt` from the caller's `ctx.now`, which may still be
    // the store's offset-0 wall clock. Wait for the server-clock sentinel
    // (resolves within ~1s on connect — this clamps the rare pre-sync window),
    // then re-run the reducer against the offset-adjusted server clock so the
    // deadline we persist is correct even on a skewed device.
    if (action.type === 'startGame' || action.type === 'advanceTurn') {
      if (!this.serverClockResolved) await this.waitForServerClock(2500);
      if (this.serverClockResolved) {
        const serverNow = Date.now() - this.serverOffsetMs;
        if (serverNow !== ctx.now) {
          next = reduce(state, action, { ...ctx, now: serverNow });
        }
      }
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