import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { initGameStore, getGameStore, useGame, useRemainingSeconds } from '../store/gameStore';
import type { DeckLang } from '../data/decks';
import { signInAnonymouslyIdempotent } from '../net/firebase';
import { RoomClient, normalizeCode } from '../net/client';
import { vibrate } from './theme';
import Lobby from './Lobby';
import GameScreen from './GameScreen';
import TimeoutSteal from './TimeoutSteal';
import Result from './Result';
import GameOver from './GameOver';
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
    let disposed = false;
    (async () => {
      try {
        const user = await signInAnonymouslyIdempotent();
        if (disposed) return;
        // Word-deck language is unknown to a joiner until the first payload;
        // the store corrects `lang` (and source words) from room meta on subscribe.
        initGameStore({ roomCode: norm, lang: 'en' as DeckLang, myUid: user.uid });
        const client = new RoomClient();
        await client.armPresence(norm, user.uid);
        if (disposed) return;
        setReady(true);
      } catch {
        if (!disposed) navigate('/');
      }
    })();
    return () => {
      disposed = true;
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

  return <RoomBody />;
}

function RoomBody() {
  const { state, myUid, dispatch } = useGame();
  const remaining = useRemainingSeconds();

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
      void dispatch({ type: 'timerExpired' });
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

  switch (state.phase) {
    case 'lobby':
      return <Lobby />;
    case 'explain':
      return <GameScreen />;
    case 'timeoutSteal':
      return <TimeoutSteal />;
    case 'result':
      return <Result />;
    case 'gameOver':
      return <GameOver />;
    default:
      return <Lobby />;
  }
}
