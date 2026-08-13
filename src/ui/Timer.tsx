import { motion, useReducedMotion } from 'framer-motion';
import styles from './Timer.module.css';

interface Props {
  seconds: number;
  /** mini = explainer view; otherwise large shared clock. */
  mini?: boolean;
}

/** Shared / explainer countdown. Escalates to amber <=10s, red at 0, with a
 * 1 Hz pulse that respects prefers-reduced-motion. Tabular numerals keep it still. */
export default function Timer({ seconds, mini }: Props) {
  const reduced = useReducedMotion() ?? false;
  const tone = seconds <= 0 ? 'out' : seconds <= 10 ? 'low' : 'normal';
  const cls = mini ? styles.mini : styles.big;
  const pulse = !reduced && seconds > 0 && seconds <= 10;

  return (
    <motion.div
      className={`${styles.timer} ${cls} ${tone === 'low' ? styles.low : ''} ${
        tone === 'out' ? styles.out : ''
      }`}
      animate={pulse ? { scale: [1, 1.08, 1] } : { scale: 1 }}
      transition={pulse ? { duration: 1 / (seconds <= 5 ? 1.5 : 1), repeat: Infinity } : { duration: 0.2 }}
      aria-live="off"
      role="timer"
    >
      {String(seconds).padStart(2, '0')}
    </motion.div>
  );
}
