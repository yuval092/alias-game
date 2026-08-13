import { describe, it, expect } from 'vitest';
import { spaceNumberAt, isStealingSpace, movePawn } from '../../src/core/board';
import type { Config } from '../../src/core/types';

const cfg: Config = {
  timerSec: 60,
  exactFinish: false,
  skipPenalty: true,
  firstWordNum: 1,
  boardSize: 45,
  stealingSpaces: [12, 24, 36],
  maxTeams: 4,
};

describe('spaceNumberAt', () => {
  it('position 0 returns firstWordNum', () => {
    expect(spaceNumberAt(0, 3)).toBe(3);
    expect(spaceNumberAt(0, 1)).toBe(1);
  });

  it('positions 1..8 map to 1..8', () => {
    expect(spaceNumberAt(1, 1)).toBe(1);
    expect(spaceNumberAt(4, 1)).toBe(4);
    expect(spaceNumberAt(8, 1)).toBe(8);
  });

  it('position 9 wraps back to 1', () => {
    expect(spaceNumberAt(9, 1)).toBe(1);
    expect(spaceNumberAt(10, 2)).toBe(2);
    expect(spaceNumberAt(17, 1)).toBe(1);
  });
});

describe('isStealingSpace', () => {
  it('detects membership', () => {
    expect(isStealingSpace(12, [12, 24, 36])).toBe(true);
    expect(isStealingSpace(36, [12, 24, 36])).toBe(true);
    expect(isStealingSpace(13, [12, 24, 36])).toBe(false);
  });
});

describe('movePawn', () => {
  it('clamps below start to 0', () => {
    const r = movePawn(0, -5, cfg);
    expect(r.to).toBe(0);
  });

  it('clamps past finish to boardSize', () => {
    const r = movePawn(43, 5, cfg);
    expect(r.to).toBe(45);
  });

  it('exactFinish reflects overshoot back', () => {
    const c = { ...cfg, boardSize: 10, exactFinish: true };
    expect(movePawn(9, 3, c).to).toBe(8); // 9+3=12 -> 2*10-12=8
    expect(movePawn(8, 3, c).to).toBe(9); // 8+3=11 -> 2*10-11=9
    expect(movePawn(7, 2, c).to).toBe(9); // 7+2=9 within range, no reflection
  });

  it('detects crossing a stealing space moving forward', () => {
    const c = { ...cfg, stealingSpaces: [2] };
    expect(movePawn(0, 3, c).crossedStealing).toBe(true); // traverses 1,2,3
    expect(movePawn(0, 3, { ...cfg, stealingSpaces: [5] }).crossedStealing).toBe(false);
    expect(movePawn(2, 1, { ...cfg, stealingSpaces: [2] }).crossedStealing).toBe(false); // departing from it
  });

  it('detects crossing backward (excludes from, includes to)', () => {
    const c = { ...cfg, stealingSpaces: [1] };
    expect(movePawn(3, -3, c).crossedStealing).toBe(true); // traverses 2,1
    // the departure space is not counted
    expect(movePawn(3, -3, { ...cfg, stealingSpaces: [3] }).crossedStealing).toBe(false);
  });

  it('detects landing ON a stealing space when moving backward (M2)', () => {
    const c = { ...cfg, stealingSpaces: [2] };
    // from 4 back by 2 lands exactly on stealing space 2.
    expect(movePawn(4, -2, c).to).toBe(2);
    expect(movePawn(4, -2, c).crossedStealing).toBe(true);
    // landing on a non-stealing space, still crossing one in between.
    expect(movePawn(5, -4, { ...cfg, stealingSpaces: [3] }).crossedStealing).toBe(true);
  });

  it('no movement does not cross anything', () => {
    expect(movePawn(5, 0, cfg).crossedStealing).toBe(false);
    expect(movePawn(5, 0, cfg).to).toBe(5);
  });

  it('exactFinish reflection still detects crossing on the outbound leg', () => {
    const c = { ...cfg, boardSize: 10, exactFinish: true, stealingSpaces: [8] };
    // 7+6=13 -> reflect to 7; the pawn traverses 8..13 outbound, hitting 8.
    expect(movePawn(7, 6, c).to).toBe(7);
    expect(movePawn(7, 6, c).crossedStealing).toBe(true);
  });

  it('exactFinish reflection detects crossing the wall space itself', () => {
    const c = { ...cfg, boardSize: 10, exactFinish: true, stealingSpaces: [10] };
    expect(movePawn(7, 6, c).crossedStealing).toBe(true); // hits the wall at 10
  });

  it('exactFinish reflection detects crossing on the way back down', () => {
    const c = { ...cfg, boardSize: 10, exactFinish: true, stealingSpaces: [9] };
    // 7+6=13 -> 10 is the wall, reflects back through 9 to land on 7.
    expect(movePawn(7, 6, c).to).toBe(7);
    expect(movePawn(7, 6, c).crossedStealing).toBe(true);
  });

  it('exactFinish reflection with no stealing space in range does not cross', () => {
    const c = { ...cfg, boardSize: 10, exactFinish: true, stealingSpaces: [2] };
    expect(movePawn(7, 6, c).crossedStealing).toBe(false);
  });
});
