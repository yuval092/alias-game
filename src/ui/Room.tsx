import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { initGameStore, getGameStore, useGame, useRemainingSeconds } from '../store/gameStore';
import type { DeckLang } from '../data/decks';
import { signInAnonymouslyIdempotent } from '../net/firebase';
import { RoomClient, normalizeCode } from '../net/client';
import { vibrate } from './theme';
import { useLocale } from './useLocale';
import { t } from '../i18n';
import Lobby from './Lobby';
import GameScreen from './GameScreen';
import TimeoutSteal from './TimeoutSteal';
import Result from './Result';
import GameOver from './GameOver';
import common from './common.module.css';
import styles from './Room.module.css';

/**
 * Room container. Signs in anonymously, initializes the app-wide GameStore for
 * this room, arms presence, then renders the screen matching `state.phase`.
 * Also owns the timer-expiry dispatch (exactly once, by the active team) and
 * the vibration pattern for phase/expiry transitions.
 */
export default function Room() {
  const { code } = useParams<{ code: string }>();
  const norm = normalizeCode(code ?? '');
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Navigating between rooms reuses this component instance; drop to the
    // loading state so the previous room never renders under the new URL.
    setReady(false);
    let disposed = false;
    let unsubPresence: (() => void) | undefined;
    (async () => {
      try {
        const user = await signInAnonymouslyIdempotent();
        if (disposed) return;
        // Word-deck language is unknown to a joiner until the first payload;
        // the store corrects `lang` (and source words) from room meta on subscribe.
        initGameStore({ roomCode: norm, lang: 'en' as DeckLang, myUid: user.uid });
        const client = new RoomClient();
        // H-6: keep the presence subscription's unsubscribe so back-navigation
        // / unmount tears down the per-visit listener (and its reconnect re-arm
        // writes) instead of leaking one per room visit. The initial `present:
        // true` write plus the live subscription mirror armPresence, but hand us
        // the dispose handle to call in cleanup.
        await client.setPresence(norm, user.uid, true);
        unsubPresence = client.subscribePresence(norm, user.uid);
        if (disposed) return;
        setReady(true);
      } catch {
        if (!disposed) navigate('/');
      }
    })();
    return () => {
      disposed = true;
      unsubPresence?.();
      try {
        getGameStore().dispose();
      } catch {
        /* store never created — nothing to dispose */
      }
    };
  }, [norm, navigate]);

  if (!ready) {
    return (
      <div className={styles.loading}>
        <span className={styles.spinner} />
      </div>
    );
  }

  // key by room so each room gets a fresh RoomBody (fresh refs, no stale expiry).
  return <RoomBody key={norm} />;
}

function RoomBody() {
  const { state, myUid, dispatch, hostUid, roomCode, error } = useGame();
  const remaining = useRemainingSeconds();
  const locale = useLocale();
  const amHost = hostUid != null && hostUid.length > 0 && hostUid === myUid;
  // True when this device's team owns the ball in the current phase: the
  // explainer in `timeoutSteal`, or the next team in `result`. The host escape
  // controls below hide when the team already has its normal buttons, so their
  // labels never collide with the explainer's/next team's.
  const amTurnOwner = state.turn ? state.turn.teamId === myUid : false;

  // Room lifecycle / cleanup. A room that reached game over is no longer in use;
  // when its HOST leaves (e.g. "play again" → navigate home) we delete it from
  // the RTDB so finished rooms don't accumulate forever. Key details:
  //  - `contextRef` always holds the latest code/uid/host (so the unmount cleanup
  //    sees current values, not mount-time ones), while `finishedRef` latches once
  //    the game ends. Deleting is race-safe: `deleteRoom` is idempotent and the
  //    RTDB rules allow a room delete only to its host, so non-hosts are denied
  //    server-side and an abandoned mid-game host does not tear the room down
  //    out from under the other players.
  const contextRef = useRef({ code: roomCode, uid: myUid, host: hostUid ?? '' });
  contextRef.current = { code: roomCode, uid: myUid, host: hostUid ?? '' };
  const finishedRef = useRef(false);
  useEffect(() => {
    if (state.phase === 'gameOver') finishedRef.current = true;
  }, [state.phase]);
  useEffect(() => {
    const client = new RoomClient();
    return () => {
      const { code, uid, host } = contextRef.current;
      if (code && host === uid && finishedRef.current) void client.deleteRoom(code, uid);
    };
  }, []);

  const turn = state.turn;
  const turnKey = turn && turn.endsAt != null ? `${turn.teamId}|${turn.endsAt}` : null;
  const expiredRef = useRef<string | null>(null);
  const prevPhase = useRef(state.phase);

  // Expiry: the active team fires timerExpired exactly once per turn and
  // vibrates heavily. Others wait for the phase transition vibration below.
  useEffect(() => {
    if (state.phase !== 'explain' || !turn || turn.endsAt == null) return;
    if (remaining > 0) return;
    if (expiredRef.current === turnKey) return;
    expiredRef.current = turnKey;
    if (turn.teamId === myUid) {
      void dispatch({ type: 'timerExpired' }).catch(() => {
        // H-5: the write was rejected; the store rolls back to the same expired
        // turn, so the latch must clear or expiry is never re-dispatched.
        expiredRef.current = null;
      });
      vibrate([200, 100, 200]);
    }
  }, [state.phase, remaining, turn, turnKey, myUid, dispatch]);

  // Light vibration for everyone on entering timeoutSteal/result/gameOver.
  useEffect(() => {
    const prev = prevPhase.current;
    if (prev === state.phase) return;
    if (state.phase === 'timeoutSteal' || state.phase === 'result') vibrate(120);
    if (state.phase === 'gameOver') vibrate([80, 60, 80, 60, 240]);
    prevPhase.current = state.phase;
  }, [state.phase]);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {error && (
        <div
          role="alert"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 10,
            padding: 'var(--sp-2) var(--sp-4)',
            background: 'var(--danger, #FF5040)',
            color: '#fff',
            fontSize: 13,
            textAlign: 'center',
          }}
        >
          {error}
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        {(() => {
          switch (state.phase) {
            case 'lobby':
              return <Lobby />;
            case 'explain':
              return <GameScreen remaining={remaining} />;
            case 'timeoutSteal':
              return <TimeoutSteal />;
            case 'result':
              return <Result />;
            case 'gameOver':
              return <GameOver />;
            default:
              return <Lobby />;
          }
        })()}
      </div>
      {/* Host admin bar during a turn. Kept in normal flow (below the game
          screen) rather than a fixed bottom overlay so it never covers the
          active explainer's Correct / Skip scoring buttons. Also shown in
          `result`/`timeoutSteal` (H-2): those phases can only be advanced by
          the next team / explainer, so if that device died the room would stall
          forever — the host gets an "advance / resolve" escape here. */}
      {amHost &&
        (state.phase === 'explain' || state.phase === 'result' || state.phase === 'timeoutSteal') && (
          <div
            style={{
              display: 'flex',
              gap: 'var(--sp-2)',
              padding: 'var(--sp-3)',
              background: 'var(--surface, #2A2624)',
            }}
          >
            {state.phase === 'result' && !amTurnOwner && (
              <button
                className={`${common.btn} ${common.btnPrimary}`}
                style={{ flex: 1 }}
                onClick={() => void dispatch({ type: 'hostResolve' })}
              >
                {t(locale, 'team.continue')}
              </button>
            )}
            {state.phase === 'timeoutSteal' && !amTurnOwner && (
              <button
                className={`${common.btn} ${common.btnDanger}`}
                style={{ flex: 1 }}
                onClick={() => void dispatch({ type: 'hostResolve' })}
              >
                {t(locale, 'game.no-one')}
              </button>
            )}
            <button
              className={`${common.btn} ${common.btnDanger}`}
              style={{ flex: 1 }}
              onClick={() => void dispatch({ type: 'endGame' })}
            >
              {t(locale, 'host.end-game')}
            </button>
          </div>
        )}
    </div>
  );
}
