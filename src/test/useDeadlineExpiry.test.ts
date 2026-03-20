import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useDeadlineExpiry } from '../hooks/useDeadlineExpiry';
import type { Slot, Reservation } from '../models/types';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const NOW = 1_000_000;

function mkSlot(id: string, status: Slot['status'] = 'reserved'): Slot {
  return { id, startTime: NOW + 3_600_000, durationMinutes: 60, status, note: null };
}

function mkRes(slotId: string, deadline: number): Reservation {
  return { id: `res-${slotId}`, slotId, requesterName: 'Test', createdAt: NOW - 60_000, confirmationDeadline: deadline };
}

describe('useDeadlineExpiry', () => {

  // ── Happy path ──────────────────────────────────────────────────────────────

  it('dispatches EXPIRE_SLOT after exact deadline delay', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry([mkSlot('s1')], { s1: mkRes('s1', NOW + 5_000) }, dispatch));

    expect(dispatch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4_999);
    expect(dispatch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('dispatches CLEAR_EXPIRED exactly 3 seconds after EXPIRE_SLOT', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry([mkSlot('s1')], { s1: mkRes('s1', NOW + 1_000) }, dispatch));

    vi.advanceTimersByTime(1_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });

    vi.advanceTimersByTime(2_999);
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'CLEAR_EXPIRED', slotId: 's1' });

    vi.advanceTimersByTime(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'CLEAR_EXPIRED', slotId: 's1' });
  });

  it('CLEAR_EXPIRED fires even after reservedKey changes (slot becomes available)', () => {
    // This is the critical regression test for the bug where CLEAR_EXPIRED
    // was being cancelled when the slot transitioned from reserved → available.
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();

    type Props = {
      slots: Slot[];
      res: Record<string, Reservation>;
    };

    const { rerender } = renderHook(
      ({ slots, res }: Props) => useDeadlineExpiry(slots, res, dispatch),
      {
        initialProps: {
          slots: [mkSlot('s1', 'reserved')],
          res: { s1: mkRes('s1', NOW + 1_000) },
        } as Props
      }
    );

    // Deadline fires — EXPIRE_SLOT dispatched
    vi.advanceTimersByTime(1_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });

    // Simulate what the reducer does: slot becomes available (reservedKey changes)
    // This would re-run the effect and cancel the CLEAR_EXPIRED timer IF it was
    // in the wrong array. The fix uses a stable ref for clear timers.
    rerender({ slots: [mkSlot('s1', 'available')], res: {} as Record<string, Reservation> });

    // CLEAR_EXPIRED must still fire 3s after EXPIRE_SLOT
    vi.advanceTimersByTime(3_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'CLEAR_EXPIRED', slotId: 's1' });
  });

  it('EXPIRE_SLOT fires exactly once per slot', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry([mkSlot('s1')], { s1: mkRes('s1', NOW + 1_000) }, dispatch));

    vi.advanceTimersByTime(10_000);
    const expireCalls = dispatch.mock.calls.filter(c => c[0].type === 'EXPIRE_SLOT');
    expect(expireCalls).toHaveLength(1);
  });

  // ── Already-expired on mount ────────────────────────────────────────────────

  it('fires immediately (next tick) when deadline already passed', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry([mkSlot('s1')], { s1: mkRes('s1', NOW - 1_000) }, dispatch));

    expect(dispatch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });

  it('fires at deadline ms=0 (exactly now)', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry([mkSlot('s1')], { s1: mkRes('s1', NOW) }, dispatch));

    vi.advanceTimersByTime(0);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });

  // ── Multiple slots ──────────────────────────────────────────────────────────

  it('registers independent timers for multiple reserved slots', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry(
      [mkSlot('s1'), mkSlot('s2'), mkSlot('s3')],
      {
        s1: mkRes('s1', NOW + 3_000),
        s2: mkRes('s2', NOW + 7_000),
        s3: mkRes('s3', NOW + 1_000),
      },
      dispatch
    ));

    vi.advanceTimersByTime(1_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's3' });
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's2' });

    vi.advanceTimersByTime(2_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });

    vi.advanceTimersByTime(4_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's2' });
  });

  it('both slots get EXPIRE_SLOT when deadlines are identical', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry(
      [mkSlot('s1'), mkSlot('s2')],
      { s1: mkRes('s1', NOW + 5_000), s2: mkRes('s2', NOW + 5_000) },
      dispatch
    ));

    vi.advanceTimersByTime(5_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's2' });
  });

  it('CLEAR_EXPIRED dispatched for each slot independently', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry(
      [mkSlot('s1'), mkSlot('s2')],
      { s1: mkRes('s1', NOW + 1_000), s2: mkRes('s2', NOW + 1_000) },
      dispatch
    ));

    vi.advanceTimersByTime(1_000 + 3_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'CLEAR_EXPIRED', slotId: 's1' });
    expect(dispatch).toHaveBeenCalledWith({ type: 'CLEAR_EXPIRED', slotId: 's2' });
  });

  // ── Filtering ───────────────────────────────────────────────────────────────

  it('skips available, confirmed, and cancelled slots', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry(
      [mkSlot('s1', 'available'), mkSlot('s2', 'confirmed'), mkSlot('s3', 'cancelled')],
      {
        s1: mkRes('s1', NOW + 1_000),
        s2: mkRes('s2', NOW + 1_000),
        s3: mkRes('s3', NOW + 1_000),
      },
      dispatch
    ));
    vi.advanceTimersByTime(10_000);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('skips reserved slots with no reservation in the map', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry([mkSlot('s1', 'reserved')], {}, dispatch));
    vi.advanceTimersByTime(60_000);
    expect(dispatch).not.toHaveBeenCalled();
  });

  // ── Cleanup / memory safety ─────────────────────────────────────────────────

  it('no EXPIRE_SLOT fires after unmount', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    const { unmount } = renderHook(() =>
      useDeadlineExpiry([mkSlot('s1')], { s1: mkRes('s1', NOW + 5_000) }, dispatch)
    );

    vi.advanceTimersByTime(2_000);
    unmount();
    vi.advanceTimersByTime(10_000);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('CLEAR_EXPIRED timer is also cancelled on unmount', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    const { unmount } = renderHook(() =>
      useDeadlineExpiry([mkSlot('s1')], { s1: mkRes('s1', NOW + 1_000) }, dispatch)
    );

    vi.advanceTimersByTime(1_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
    dispatch.mockClear();

    unmount();
    vi.advanceTimersByTime(10_000);
    expect(dispatch).not.toHaveBeenCalled();
  });

  // ── Re-registration ─────────────────────────────────────────────────────────

  it('re-registers timer when deadline changes — old timer cancelled', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    const { rerender } = renderHook(
      ({ slots, res }: { slots: Slot[]; res: Record<string, Reservation> }) =>
        useDeadlineExpiry(slots, res, dispatch),
      { initialProps: { slots: [mkSlot('s1')], res: { s1: mkRes('s1', NOW + 5_000) } } }
    );

    rerender({ slots: [mkSlot('s1')], res: { s1: mkRes('s1', NOW + 15_000) } });

    vi.advanceTimersByTime(5_000);
    expect(dispatch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(10_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });

  it('cancels timer when slot transitions away from reserved', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    const { rerender } = renderHook(
      ({ slots, res }: { slots: Slot[]; res: Record<string, Reservation> }) =>
        useDeadlineExpiry(slots, res, dispatch),
      { initialProps: { slots: [mkSlot('s1', 'reserved')], res: { s1: mkRes('s1', NOW + 5_000) } } }
    );

    rerender({ slots: [mkSlot('s1', 'confirmed')], res: { s1: mkRes('s1', NOW + 5_000) } });

    vi.advanceTimersByTime(10_000);
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });

  it('new slot added: registers timer for newly-reserved slot', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    const { rerender } = renderHook(
      ({ slots, res }: { slots: Slot[]; res: Record<string, Reservation> }) =>
        useDeadlineExpiry(slots, res, dispatch),
      { initialProps: { slots: [] as Slot[], res: {} as Record<string, Reservation> } }
    );

    rerender({ slots: [mkSlot('s1', 'reserved')], res: { s1: mkRes('s1', NOW + 3_000) } });

    vi.advanceTimersByTime(3_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });

  // ── Large and small delays ──────────────────────────────────────────────────

  it('handles 24-hour deadline without overflow', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    const twentyFourHours = 24 * 60 * 60 * 1_000;
    renderHook(() => useDeadlineExpiry(
      [mkSlot('s1')],
      { s1: mkRes('s1', NOW + twentyFourHours) },
      dispatch
    ));

    vi.advanceTimersByTime(twentyFourHours - 1);
    expect(dispatch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });

  it('handles deadline far in the past — fires on next tick', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();
    renderHook(() => useDeadlineExpiry(
      [mkSlot('s1')],
      { s1: mkRes('s1', NOW - 24 * 60 * 60 * 1_000) },
      dispatch
    ));

    vi.advanceTimersByTime(0);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });

  it('registers new timer when slot is reserved again after expiry', () => {
    vi.setSystemTime(NOW);
    const dispatch = vi.fn();

    const { rerender } = renderHook(
      ({ slots, res }: { slots: Slot[]; res: Record<string, Reservation> }) =>
        useDeadlineExpiry(slots, res, dispatch),
      { initialProps: { slots: [mkSlot('s1', 'reserved')], res: { s1: mkRes('s1', NOW + 2_000) } } }
    );

    vi.advanceTimersByTime(2_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
    dispatch.mockClear();

    rerender({
      slots: [mkSlot('s1', 'reserved')],
      res: { s1: mkRes('s1', NOW + 10_000) },
    });

    vi.advanceTimersByTime(10_000);
    expect(dispatch).toHaveBeenCalledWith({ type: 'EXPIRE_SLOT', slotId: 's1' });
  });
});
