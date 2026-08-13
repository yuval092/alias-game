import { motion } from 'framer-motion';
import { useGame } from '../store/gameStore';
import { t } from '../i18n';
import { useLocale } from './useLocale';
import TeamAvatar from './TeamAvatar';
import common from './common.module.css';
import styles from './Result.module.css';

/** Interstitial showing each team's movement for the resolved turn. */
export default function Result() {
  const { state, myUid, dispatch } = useGame();
  const locale = useLocale();
  const moved = state.lastResult?.moved ?? {};
  // The pending turn belongs to the next team — only they (or the host) advance.
  const nextTeamId = state.turn?.teamId ?? null;
  const amNext = nextTeamId === myUid;
  const nextTeam = nextTeamId ? state.teams[nextTeamId] : undefined;

  const entries = state.order
    .map((id) => ({ team: state.teams[id], delta: moved[id] ?? 0 }))
    .filter((e) => e.team);

  return (
    <div className={common.shell}>
      <motion.h1 className={styles.title} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
        {t(locale, 'result.turn-result')}
      </motion.h1>

      <div className={styles.list}>
        {entries.map(({ team, delta }, i) => (
          <motion.div
            key={team.id}
            className={styles.row}
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.12 }}
          >
            <TeamAvatar team={team} isYou={team.id === myUid} size={40} />
            <span className={styles.teamName}>{team.name}</span>
            <span
              className={`${styles.delta} ${delta > 0 ? styles.pos : delta < 0 ? styles.neg : ''}`}
            >
              {delta > 0 ? `+${delta}` : delta}
            </span>
          </motion.div>
        ))}
      </div>

      {amNext ? (
        <button
          className={`${common.btn} ${common.btnPrimary}`}
          onClick={() => void dispatch({ type: 'advanceTurn' })}
        >
          {t(locale, 'team.continue')}
        </button>
      ) : (
        <p style={{ textAlign: 'center', color: 'var(--ink-muted)', margin: 0 }}>
          {t(locale, 'result.waiting-for-team', { team: nextTeam?.name ?? '…' })}
        </p>
      )}
    </div>
  );
}
