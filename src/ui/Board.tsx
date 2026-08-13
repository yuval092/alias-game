import { motion } from 'framer-motion';
import type { CSSProperties } from 'react';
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

/** Rotate hue along the track so the serpentine reads as a colorful winding path. */
function trackHue(pos: number, total: number): number {
  return 10 + (pos / Math.max(1, total)) * 230; // warm → blue across the wheel
}

/**
 * The shared board track: `boardSize` numbered spaces from Start (0) to Finish.
 * Presented as a colorful serpentine (boustrophedon) path that folds left/right
 * so the linear track visually winds across the board — Start and Finish are
 * marked, stealing spaces are highlighted, and each team's pawn is a colored
 * marker that flies along the path (framer-motion shared layout) as it moves.
 * Primary UI for spectators during a turn.
 */
export default function Board({ teams, boardSize, stealingSpaces, activeTeamId }: Props) {
  const locale = useLocale();
  const positions = Array.from({ length: boardSize + 1 }, (_, i) => i);
  const steal = new Set(stealingSpaces);
  const total = positions.length;

  // Lay the linear track out as a winding grid: enough columns for a satisfying
  // horizontal run, folding each row back on the previous one.
  const cols = Math.max(4, Math.min(11, Math.ceil(Math.sqrt(total) * 1.25)));
  const gridPos = (pos: number): { gridRowStart: number; gridColumnStart: number } => {
    const row = Math.floor(pos / cols);
    let col = pos % cols;
    if (row % 2 === 1) col = cols - 1 - col; // serpentine fold
    return { gridRowStart: row + 1, gridColumnStart: col + 1 };
  };

  const activePos = teams.find((tm) => tm.id === activeTeamId)?.pawnPos;

  return (
    <div
      className={styles.board}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {positions.map((pos) => {
        const pawns = teams.filter((tm) => tm.pawnPos === pos);
        const isStart = pos === 0;
        const isFinish = pos === boardSize;
        const isSteal = steal.has(pos);
        const isActive = pos === activePos;

        const cls = [
          styles.cell,
          isStart ? styles.start : '',
          isFinish ? styles.finish : '',
          isSteal ? styles.steal : '',
          isActive ? styles.active : '',
        ]
          .filter(Boolean)
          .join(' ');

        const cellStyle = {
          ...gridPos(pos),
          '--track-hue': `${trackHue(pos, total)}`,
          animationDelay: `${pos * 18}ms`,
        } as CSSProperties;

        return (
          <motion.div
            key={pos}
            layout
            className={cls}
            style={cellStyle}
            initial={false}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24 }}
          >
            <span className={styles.flag}>
              {isStart ? '🚩' : isFinish ? '🏆' : isSteal ? '⚡' : ''}
            </span>
            <span className={styles.num}>
              {isStart ? t(locale, 'game.start') : isFinish ? t(locale, 'game.finish') : pos}
            </span>
            <div className={styles.pawns}>
              {pawns.map((tm) => (
                <motion.span
                  key={tm.id}
                  layout
                  layoutId={`pawn-${tm.id}`}
                  className={`${styles.pawn} ${tm.id === activeTeamId ? styles.activePawn : ''}`}
                  style={
                    {
                      background: TEAM_COLOR_VAR[tm.color],
                      '--team-glow': TEAM_COLOR_VAR[tm.color],
                    } as CSSProperties
                  }
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 25 }}
                  title={tm.name}
                >
                  {ICON_EMOJI[tm.icon] ?? '•'}
                </motion.span>
              ))}
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}
