import { useEffect, useRef } from 'react';
import type { Slot, Reservation } from '../models/types';
import type { SlotsAction } from '../store/slotsReducer';

/**
 * useDeadlineExpiry
 *
 * Registers exactly one setTimeout per reserved slot keyed on its deadline.
 * When the timer fires, dispatches EXPIRE_SLOT. Then dispatches CLEAR_EXPIRED
 * after 3 seconds so the expiry message shows briefly before the slot reopens.
 *
 * KEY DESIGN DECISION — why CLEAR_EXPIRED uses a separate ref:
 *
 * After EXPIRE_SLOT fires, the slot status changes to 'available', which
 * changes reservedKey, which triggers a new useEffect run, which calls the
 * cleanup, which would clearTimeout the CLEAR_EXPIRED timer before it fires.
 * This would leave slotUI.justExpired = true permanently — the "expired" message
 * would never clear and the slot would never become bookable again.
 *
 * Solution: expiry timers (tied to reservedKey) and clear timers (independent
 * of slot status) are tracked in separate structures:
 * - expiryTimers[] — cleared on effect cleanup (when reservedKey changes)
 * - clearTimerRef  — a stable ref, cleared only on component unmount
 *
 * Guarantees:
 * - Never polls. Never derives state in a render loop.
 * - Fires exactly once per (slotId, deadline) pair.
 * - Expiry timers cleared when slot transitions away from reserved.
 * - Clear timers always fire unless the component unmounts.
 * - No memory leaks.
 */
export function useDeadlineExpiry(
  slots: Slot[],
  reservations: Record<string, Reservation>,
  dispatch: React.Dispatch<SlotsAction>
): void {
  // Stable ref for CLEAR_EXPIRED timers — must survive the reservedKey cleanup
  const clearTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Clean up all clear timers on unmount only
  useEffect(() => {
    return () => {
      clearTimersRef.current.forEach(clearTimeout);
      clearTimersRef.current.clear();
    };
  }, []);

  const reservedKey = slots
    .filter(s => s.status === 'reserved')
    .map(s => {
      const r = reservations[s.id];
      return `${s.id}:${r?.confirmationDeadline ?? 0}`;
    })
    .join(',');

  useEffect(() => {
    const now = Date.now();
    const expiryTimers: ReturnType<typeof setTimeout>[] = [];

    slots.forEach(slot => {
      if (slot.status !== 'reserved') return;
      const res = reservations[slot.id];
      if (!res) return;

      const delay = res.confirmationDeadline - now;

      const expire = () => {
        dispatch({ type: 'EXPIRE_SLOT', slotId: slot.id });

        // Cancel any existing clear timer for this slot before registering a new one.
        // This handles the case where a slot expires, gets re-reserved, and expires again.
        const existing = clearTimersRef.current.get(slot.id);
        if (existing !== undefined) clearTimeout(existing);

        // CLEAR_EXPIRED timer stored in the stable ref — NOT in expiryTimers[].
        // This ensures it survives the cleanup that fires when the slot's status
        // changes from reserved → available (which would re-run this effect).
        const clearTimer = setTimeout(() => {
          dispatch({ type: 'CLEAR_EXPIRED', slotId: slot.id });
          clearTimersRef.current.delete(slot.id);
        }, 3_000);

        clearTimersRef.current.set(slot.id, clearTimer);
      };

      const t = setTimeout(expire, delay <= 0 ? 0 : delay);
      expiryTimers.push(t);
    });

    // Only expiry timers are cleared here — CLEAR_EXPIRED timers survive
    // this cleanup so they can fire after reservedKey changes.
    return () => expiryTimers.forEach(clearTimeout);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservedKey]);
}
