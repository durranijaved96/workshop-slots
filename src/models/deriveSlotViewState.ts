import type {
  Slot,
  Reservation,
  SlotUIState,
  ViewerRole,
  SlotViewState,
  SlotAction,
} from './types';

/**
 * deriveSlotViewState
 *
 * The ONLY place in the codebase that translates domain state into UI decisions.
 * No component may branch on slot.status directly — all UI logic lives here.
 *
 * Receives three inputs:
 *   slot        — pure domain object (what the server stores)
 *   reservation — associated reservation, or null
 *   ui          — per-slot UI state (optimistic flag, expiry flag) — never sent to server
 *   role        — viewer's role
 *   now         — injectable timestamp for deterministic tests
 *
 * Pure function — no side effects, no DOM dependency, fully unit-testable.
 */
export function deriveSlotViewState(
  slot: Slot,
  reservation: Reservation | null,
  ui: SlotUIState,
  role: ViewerRole,
  now: number = Date.now()
): SlotViewState {

  // ── Priority 1: justExpired flag ──────────────────────────────────────────
  // Set by EXPIRE_SLOT. Slot status is already 'available' but we show the
  // expiry message for 3 seconds so the user sees a clear expiry notification.
  if (ui.justExpired) {
    return {
      kind: 'EXPIRED',
      badge: 'expired',
      headline: role === 'operator' ? 'Reservation expired' : 'Your reservation expired',
      subline: 'Slot is now available again',
      actions: [],
      showRequesterName: false,
      requesterName: null,
    };
  }

  // ── Priority 2: deadline passed before timer fired ────────────────────────
  // Guards against stale PENDING in the gap between the deadline passing
  // and the setTimeout dispatching EXPIRE_SLOT.
  if (
    slot.status === 'reserved' &&
    reservation !== null &&
    reservation.confirmationDeadline < now
  ) {
    return {
      kind: 'EXPIRED',
      badge: 'expired',
      headline: role === 'operator' ? 'Reservation expired' : 'Your reservation expired',
      subline: 'Slot is now available again',
      actions: [],
      showRequesterName: false,
      requesterName: null,
    };
  }

  // ── Status-driven states ───────────────────────────────────────────────────
  switch (slot.status) {

    case 'available':
      return {
        kind: 'OPEN',
        badge: 'available',
        headline: 'Available',
        subline: null,
        actions: role === 'requester'
          ? [{ id: 'reserve', label: 'Reserve slot', variant: 'primary' }]
          : [],
        showRequesterName: false,
        requesterName: null,
      };

    case 'reserved': {
      // Defensive: reserved slot with no matching reservation
      if (!reservation) {
        return {
          kind: 'OPEN',
          badge: 'available',
          headline: 'Available',
          subline: null,
          actions: role === 'requester'
            ? [{ id: 'reserve', label: 'Reserve slot', variant: 'primary' }]
            : [],
          showRequesterName: false,
          requesterName: null,
        };
      }

      const total = reservation.confirmationDeadline - reservation.createdAt;
      const remaining = reservation.confirmationDeadline - now;
      const deadlineMs = remaining;
      const deadlinePct = total > 0
        ? Math.max(0, Math.min(100, (remaining / total) * 100))
        : 0;

      const operatorActions: SlotAction[] = [
        { id: 'confirm', label: 'Confirm', variant: 'success' },
        { id: 'cancel', label: 'Cancel', variant: 'danger' },
      ];

      return {
        kind: 'PENDING',
        badge: 'reserved',
        headline: role === 'operator'
          ? `Reserved by ${reservation.requesterName}`
          : 'Pending confirmation',
        subline: role === 'operator'
          ? 'Awaiting your confirmation'
          : 'Waiting for operator to confirm',
        actions: role === 'operator' ? operatorActions : [],
        showRequesterName: role === 'operator',
        requesterName: role === 'operator' ? reservation.requesterName : null,
        deadlineMs,
        deadlinePct,
      };
    }

    case 'confirmed': {
      const name = reservation?.requesterName ?? null;
      return {
        kind: 'CONFIRMED',
        badge: 'confirmed',
        headline: role === 'operator' && name
          ? `Confirmed — ${name}`
          : 'Confirmed',
        subline: 'Booking confirmed',
        actions: role === 'operator'
          ? [{ id: 'cancel', label: 'Cancel booking', variant: 'danger' }]
          : [],
        showRequesterName: role === 'operator',
        requesterName: role === 'operator' ? name : null,
      };
    }

    case 'cancelled':
      return {
        kind: 'CANCELLED',
        badge: 'cancelled',
        headline: 'Cancelled',
        subline: role === 'operator' ? 'Reopen to accept new bookings' : null,
        actions: role === 'operator'
          ? [{ id: 'reopen', label: 'Reopen slot', variant: 'default' }]
          : [],
        showRequesterName: false,
        requesterName: null,
      };
  }
}
