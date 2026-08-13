import { motion } from 'framer-motion';
import type { Team } from '../core';
import { t } from '../i18n';
import { ICON_EMOJI, TEAM_COLOR_VAR } from './theme';
import { useLocale } from './useLocale';
import styles from './Board.module.css';

interface Props {
  teams: Team[];
  boardSize: number;
  stealingSpaces: number[];
  activeTeamId?: string;
}

/**
 * The shared board track: `boardSize` numbered spaces from Start (0) to Finish.
 * Stealing spaces are highlighted; each team's pawn is a colored marker at its
 * `pawnPos`. Primary UI for spectators during a turn.
 */
export default function Board({ teams, boardSize, stealingSpaces, activeTeamId }: Props) {
  const locale = useLocale();
  const positions = Array.from({ length: boardSize + 1 }, (_, i) => i);
  const steal = new Set(stealingSpaces);

  return (
    <div className={styles.board}>
      {positions.map((pos) => {
        const pawns = teams.filter((tm) => tm.pawnPos === pos);
        return (
          <div
            key={pos}
            className={`${styles.cell} ${pos === 0 ? styles.start : pos === boardSize ? styles.finish : ''} ${
              steal.has(pos) ? styles.steal : ''
            }`}
          >
            <span className={styles.num}>
              {pos === 0 ? t(locale, 'game.start') : pos === boardSize ? t(locale, 'game.finish') : pos}
            </span>
            <div className={styles.pawns}>
              {pawns.map((tm) => (
                <motion.span
                  key={tm.id}
                  className={`${styles.pawn} ${tm.id === activeTeamId ? styles.activePawn : ''}`}
                  style={{ background: TEAM_COLOR_VAR[tm.color] }}
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 25 }}
                  title={tm.name}
                >
                  {ICON_EMOJI[tm.icon] ?? '•'}
                </motion.span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
