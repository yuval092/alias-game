import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useGame } from '../store/gameStore';
import { t } from '../i18n';
import { RoomClient } from '../net/client';
import { copyText, vibrate } from './theme';
import { useLocale } from './useLocale';
import TeamAvatar from './TeamAvatar';
import Settings from './Settings';
import common from './common.module.css';
import styles from './Lobby.module.css';

/** Pre-game room. Shows the shareable code, the roster, and (for the host) the
 * settings panel + start button. */
export default function Lobby() {
  const { state, myUid, hostUid, roomCode, dispatch } = useGame();
  const locale = useLocale();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion() ?? false;

  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // L9: clear the "copied" reset timer on unmount so it can't set state after
  // the component is gone.
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  const amHost = hostUid != null && hostUid.length > 0 && hostUid === myUid;
  const teamList = state.order.map((id) => state.teams[id]).filter(Boolean);

  const handleCopy = async () => {
    await copyText(roomCode);
    setCopied(true);
    vibrate(40);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1600);
  };

  const handleLeave = async () => {
    try {
      const client = new RoomClient();
      if (amHost) {
        // The host leaving dissolves the room entirely (rules gate to host).
        await client.deleteRoom(roomCode, myUid);
      } else {
        await client.leaveRoom(roomCode, myUid);
      }
    } finally {
      navigate('/');
    }
  };

  return (
    <div className={styles.screen}>
      <div className={styles.topRow}>
        <span className={styles.heading}>{t(locale, 'lobby.room-code')}</span>
        <button className={styles.leave} onClick={handleLeave}>
          {t(locale, 'lobby.leave')}
        </button>
      </div>

      <button className={styles.codeBlock} onClick={handleCopy}>
        <span className={styles.code} dir="ltr">
          {roomCode}
        </span>
        <span className={styles.copyHint}>
          {copied ? t(locale, 'lobby.copied') : t(locale, 'lobby.copy-code')}
        </span>
      </button>

      <div className={styles.section}>
        <span className={styles.sectionTitle}>{t(locale, 'lobby.teams')}</span>
        <div className={styles.roster}>
          {teamList.length === 0 && (
            <p className={styles.empty}>{t(locale, 'lobby.waiting')}</p>
          )}
          {teamList.map((team, i) => (
            <motion.div
              key={team.id}
              className={styles.teamRow}
              initial={reduceMotion ? false : { opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.06 }}
            >
              <TeamAvatar team={team} isYou={team.id === myUid} size={44} />
              <div className={styles.teamInfo}>
                <span className={styles.teamName}>{team.name}</span>
                <span className={styles.teamMeta}>
                  {team.id === hostUid && (
                    <span className={styles.badge}>{t(locale, 'lobby.host')}</span>
                  )}
                  {team.id === myUid && (
                    <span className={styles.badgeYou}>{t(locale, 'lobby.you')}</span>
                  )}
                  <span className={team.present ? styles.present : styles.away}>
                    {team.present ? t(locale, 'lobby.active') : t(locale, 'lobby.away')}
                  </span>
                </span>
              </div>
            </motion.div>
          ))}
        </div>
      </div>

      {amHost ? (
        <>
          <Settings />
          <button
            className={`${common.btn} ${common.btnPrimary}`}
            disabled={teamList.length < 2}
            onClick={() => void dispatch({ type: 'startGame', deckSeed: Math.floor(Math.random() * 2 ** 31) })}
          >
            {t(locale, 'lobby.start-game')}
          </button>
        </>
      ) : (
        <p className={styles.waiting}>{t(locale, 'lobby.waiting-for-host')}</p>
      )}
    </div>
  );
}
