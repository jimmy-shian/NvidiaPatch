/**
 * 全域網路中斷防護（Network Guard）測試
 */
import { describe, it, expect, beforeEach } from 'vitest';
const guard = require('../../gateway/cooldown/networkGuard');

describe('networkGuard', () => {
  beforeEach(() => {
    guard.resetNetworkGuard();
  });

  it('does not pause before threshold is reached', () => {
    const r1 = guard.recordNetworkFailure(1000);
    const r2 = guard.recordNetworkFailure(1001);
    expect(r1.paused).toBe(false);
    expect(r2.paused).toBe(false);
    expect(guard.isNetworkPaused(1001)).toBe(false);
    expect(guard.getNetworkPauseWaitMs(1001)).toBe(0);
  });

  it('pauses with 10s base pause when threshold (3) reached', () => {
    guard.recordNetworkFailure(0);
    guard.recordNetworkFailure(1);
    const r = guard.recordNetworkFailure(2);
    expect(r.paused).toBe(true);
    expect(r.pauseMs).toBe(10000);
    expect(guard.isNetworkPaused(2)).toBe(true);
    expect(guard.getNetworkPauseWaitMs(2)).toBe(10000);
  });

  it('applies exponential backoff 10s -> 20s -> 40s -> 60s (capped)', () => {
    guard.recordNetworkFailure(0);
    guard.recordNetworkFailure(1);
    expect(guard.recordNetworkFailure(2).pauseMs).toBe(10000);  // 3rd
    expect(guard.recordNetworkFailure(3).pauseMs).toBe(20000);  // 4th
    expect(guard.recordNetworkFailure(4).pauseMs).toBe(40000);  // 5th
    expect(guard.recordNetworkFailure(5).pauseMs).toBe(60000);  // 6th (capped)
    expect(guard.recordNetworkFailure(6).pauseMs).toBe(60000);  // 7th (still capped)
  });

  it('pause expiry clears isNetworkPaused', () => {
    guard.recordNetworkFailure(0);
    guard.recordNetworkFailure(1);
    guard.recordNetworkFailure(2); // pausedUntil = 10002 (10s)
    expect(guard.isNetworkPaused(10001)).toBe(true);
    expect(guard.isNetworkPaused(10002)).toBe(false);
    expect(guard.getNetworkPauseWaitMs(10002)).toBe(0);
  });

  it('recordNetworkSuccess resets counter and pause', () => {
    guard.recordNetworkFailure(0);
    guard.recordNetworkFailure(1);
    guard.recordNetworkFailure(2);
    expect(guard.isNetworkPaused(3)).toBe(true);
    guard.recordNetworkSuccess();
    expect(guard.getNetworkFailures()).toBe(0);
    expect(guard.isNetworkPaused(3)).toBe(false);
  });

  it('counter reset makes next pause require threshold again', () => {
    guard.recordNetworkFailure(0);
    guard.recordNetworkFailure(1);
    guard.recordNetworkFailure(2); // paused
    guard.recordNetworkSuccess();   // reset
    const r = guard.recordNetworkFailure(100);
    expect(r.paused).toBe(false);
    expect(r.consecutiveNetworkFailures).toBe(1);
  });
});
