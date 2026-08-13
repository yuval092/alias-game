import type { Config } from './types';

/**
 * The word-selector number for a pawn position. Position 0 (Start) uses the
 * configured firstWordNum; otherwise the board's numbered spaces 1–8 repeat.
 */
export function spaceNumberAt(pos: number, firstWordNum: number): number {
  if (pos === 0) return firstWordNum;
  return ((pos - 1) % 8) + 1;
}

export function isStealingSpace(pos: number, stealingSpaces: number[]): boolean {
  return stealingSpaces.includes(pos);
}

/**
 * Moves a pawn by `delta`, clamping the result to [0, boardSize]. When
 * `exactFinish` is true and the raw target overshoots past boardSize, the
 * target is reflected back (`to = 2*boardSize - rawTarget`) so the pawn never
 * lands beyond finish.
 *
 * `crossedStealing` reports whether the traversed range (exclusive of `from`,
 * inclusive of `to`) intersects any stealing space. This works for forward
 * AND backward movement.
 */
export function movePawn(
  from: number,
  delta: number,
  config: Config,
): { to: number; crossedStealing: boolean } {
  let target = from + delta;
  if (config.exactFinish && target > config.boardSize) {
    target = 2 * config.boardSize - target;
  }
  const to = Math.max(0, Math.min(config.boardSize, target));

  let crossedStealing = false;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  for (let p = lo; p <= hi; p++) {
    // Exclude the departure space, include the landing space (both directions).
    if (p !== from && isStealingSpace(p, config.stealingSpaces)) {
      crossedStealing = true;
      break;
    }
  }

  return { to, crossedStealing };
}
