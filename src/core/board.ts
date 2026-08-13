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
 * `crossedStealing` reports whether the traversed range intersects any
 * stealing space. The pawn physically covers the FULL raw range — including,
 * on an exactFinish reflection, the out-and-back legs to the wall — so the
 * scan uses the raw target, not the post-reflection landing.
 */
export function movePawn(
  from: number,
  delta: number,
  config: Config,
): { to: number; crossedStealing: boolean } {
  const rawTarget = from + delta;
  const reflected = config.exactFinish && rawTarget > config.boardSize;
  const to = Math.max(
    0,
    Math.min(config.boardSize, reflected ? 2 * config.boardSize - rawTarget : rawTarget),
  );

  let crossedStealing = false;
  const scan = (lo: number, hi: number): void => {
    for (let p = lo; p <= hi && !crossedStealing; p++) {
      // Exclude the departure space; the wall space counts once (outbound leg).
      if (p !== from && isStealingSpace(p, config.stealingSpaces)) crossedStealing = true;
    }
  };
  scan(Math.min(from, rawTarget), Math.max(from, rawTarget));
  if (reflected) scan(to, config.boardSize - 1);

  return { to, crossedStealing };
}
