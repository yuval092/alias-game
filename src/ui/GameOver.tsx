import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useGame } from '../store/gameStore';
import { t } from '../i18n';
import { useLocale } from './useLocale';
import common from './common.module.css';
import styles from './GameOver.module.css';

/** Game over: the winner is a team, not a player. Host may play again. */
export default function GameOver() {
  const { state, myUid, hostUid } = useGame();
  const locale = useLocale();
  const navigate = useNavigate();

  const winner = state.winner ? state.teams[state.winner] : undefined;
  const amHost = hostUid != null && hostUid.length > 0 && hostUid === myUid;

  return (
    <div className={common.shell}>
      <motion.h1
        className={styles.title}
        initial={{ scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 18 }}
      >
        {t(locale, 'game-over.wins', {
          team: winner ? winner.name : '—',
        })}
      </motion.h1>

      {amHost ? (
        <button
          className={`${common.btn} ${common.btnPrimary}`}
          onClick={() => navigate('/')}
        >
          {t(locale, 'game-over.play-again')}
        </button>
      ) : (
        <p className={styles.waiting}>{t(locale, 'game-over.waiting-host')}</p>
      )}
    </div>
  );
}
