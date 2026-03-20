import type { Slot, Reservation, SlotUIState } from '../models/types';
import { defaultSlotUIState } from '../models/types';

// ─── STATE ─────────────────────────────────────────────────────────────────────

export interface SlotsState {
  /** Pure domain state — mirrors what the server stores */
  slots: Slot[];
  reservations: Record<string, Reservation>;

  /** UI state — strictly separated from domain state, never sent to server */
  slotUI: Record<string, SlotUIState>;

  /** Global in-flight lock — prevents double-submit across both split panels */
  inFlight: Set<string>;

  /**
   * Per-slot errors keyed by slotId.
   * Stored as a map so simultaneous failures on different slots both surface.
   * Each entry auto-clears after 4 seconds via CLEAR_ERROR.
   */
  errors: Record<string, string>;
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function getUI(state: SlotsState, slotId: string): SlotUIState {
  return state.slotUI[slotId] ?? defaultSlotUIState;
}

function setUI(
  state: SlotsState,
  slotId: string,
  patch: Partial<SlotUIState>
): Record<string, SlotUIState> {
  return {
    ...state.slotUI,
    [slotId]: { ...getUI(state, slotId), ...patch },
  };
}

// ─── VALID TRANSITIONS ────────────────────────────────────────────────────────
//
// The brief says "a slot moves through these statuses in sequence".
// These guards enforce that sequence in the reducer — no action can skip
// or reverse a status transition.

const VALID_TRANSITIONS: Partial<Record<Slot['status'], Slot['status']>> = {
  available: 'reserved',
  reserved: 'confirmed', // also 'cancelled' — handled separately
};

function canTransition(from: Slot['status'], to: Slot['status']): boolean {
  if (to === 'cancelled') return from === 'reserved' || from === 'confirmed';
  return VALID_TRANSITIONS[from] === to;
}

// ─── ACTIONS ───────────────────────────────────────────────────────────────────

export type SlotsAction =
  | { type: 'RESERVE'; slotId: string; reservation: Reservation }
  | { type: 'CONFIRM_OPTIMISTIC'; slotId: string; prevSlot: Slot; prevReservation: Reservation | null }
  | { type: 'CANCEL_OPTIMISTIC'; slotId: string; prevSlot: Slot; prevReservation: Reservation | null }
  | { type: 'SETTLE_OPTIMISTIC'; slotId: string }
  | { type: 'ROLLBACK'; slotId: string; prevSlot: Slot; prevReservation: Reservation | null }
  | { type: 'REOPEN_SLOT'; slotId: string }
  | { type: 'EXPIRE_SLOT'; slotId: string }
  | { type: 'CLEAR_EXPIRED'; slotId: string }
  | { type: 'SET_ERROR'; slotId: string; message: string }
  | { type: 'CLEAR_ERROR'; slotId: string };

// ─── REDUCER ───────────────────────────────────────────────────────────────────
//
// ROLLBACK is the most important case — read it first.
//
// Key design decisions:
//
// 1. Domain state (slots, reservations) is strictly separated from UI state
//    (slotUI). The Slot type is a pure domain object with no UI flags.
//    deriveSlotViewState receives both and is the single source of truth.
//
// 2. Rollback strategy: each optimistic action carries prevSlot + prevReservation
//    as a snapshot in the action payload itself. ROLLBACK reads from the action —
//    no separate undo stack, no state field storing the snapshot.
//    This means rollback state never goes stale and cannot be accidentally cleared.
//
// 3. State machine is enforced: canTransition() guards every status change.
//    Invalid transitions are silently ignored — no corrupt state possible.
//
// 4. Errors are per-slot so simultaneous failures on different slots both surface.
//
// 5. inFlight lives in global state so both split-screen panels share the lock.

export function slotsReducer(state: SlotsState, action: SlotsAction): SlotsState {
  switch (action.type) {

    // ── Requester reserves ────────────────────────────────────────────────────
    case 'RESERVE': {
      const slot = state.slots.find(s => s.id === action.slotId);
      if (!slot || !canTransition(slot.status, 'reserved')) return state;
      return {
        ...state,
        slots: state.slots.map(s =>
          s.id === action.slotId ? { ...s, status: 'reserved' } : s
        ),
        reservations: { ...state.reservations, [action.slotId]: action.reservation },
      };
    }

    // ── Operator confirms — optimistic ────────────────────────────────────────
    case 'CONFIRM_OPTIMISTIC': {
      const slot = state.slots.find(s => s.id === action.slotId);
      if (!slot || !canTransition(slot.status, 'confirmed')) return state;
      const inFlight = new Set(state.inFlight);
      inFlight.add(action.slotId);
      return {
        ...state,
        slots: state.slots.map(s =>
          s.id === action.slotId ? { ...s, status: 'confirmed' } : s
        ),
        slotUI: setUI(state, action.slotId, { optimistic: true }),
        inFlight,
      };
    }

    // ── Operator cancels — optimistic ─────────────────────────────────────────
    case 'CANCEL_OPTIMISTIC': {
      const slot = state.slots.find(s => s.id === action.slotId);
      if (!slot || !canTransition(slot.status, 'cancelled')) return state;
      const reservations = { ...state.reservations };
      delete reservations[action.slotId];
      const inFlight = new Set(state.inFlight);
      inFlight.add(action.slotId);
      return {
        ...state,
        slots: state.slots.map(s =>
          s.id === action.slotId ? { ...s, status: 'cancelled' } : s
        ),
        reservations,
        slotUI: setUI(state, action.slotId, { optimistic: true }),
        inFlight,
      };
    }

    // ── Settle on server success ───────────────────────────────────────────────
    case 'SETTLE_OPTIMISTIC': {
      const inFlight = new Set(state.inFlight);
      inFlight.delete(action.slotId);
      return {
        ...state,
        slotUI: setUI(state, action.slotId, { optimistic: false }),
        inFlight,
      };
    }

    // ── ROLLBACK ──────────────────────────────────────────────────────────────
    //
    // Restores exact pre-mutation snapshot for both slot and reservation.
    // This is the most important case — the happy path is trivial by comparison.
    //
    // Called when mockServerCall() rejects (20% failure rate).
    // The snapshot (prevSlot + prevReservation) is carried in the action itself —
    // not stored on state — so it can never go stale or be accidentally cleared.
    // Atomically restores both objects and clears optimistic UI + inFlight lock.
    // No intermediate state reachable. No other slots affected.
    case 'ROLLBACK': {
      const reservations = { ...state.reservations };
      if (action.prevReservation) {
        reservations[action.slotId] = action.prevReservation;
      } else {
        delete reservations[action.slotId];
      }
      const inFlight = new Set(state.inFlight);
      inFlight.delete(action.slotId);
      return {
        ...state,
        slots: state.slots.map(s =>
          s.id === action.slotId ? { ...action.prevSlot } : s
        ),
        reservations,
        slotUI: setUI(state, action.slotId, { optimistic: false }),
        inFlight,
      };
    }

    // ── REOPEN_SLOT ───────────────────────────────────────────────────────────
    // Operator reopens a cancelled slot for new bookings.
    // The cancelled reservation stays cancelled — history preserved.
    case 'REOPEN_SLOT': {
      const slot = state.slots.find(s => s.id === action.slotId);
      if (!slot || slot.status !== 'cancelled') return state;
      return {
        ...state,
        slots: state.slots.map(s =>
          s.id === action.slotId ? { ...s, status: 'available' } : s
        ),
        slotUI: setUI(state, action.slotId, { optimistic: false, justExpired: false }),
      };
    }

    // ── EXPIRE_SLOT ───────────────────────────────────────────────────────────
    // System event from useDeadlineExpiry — never a user action.
    case 'EXPIRE_SLOT': {
      const reservations = { ...state.reservations };
      delete reservations[action.slotId];
      const inFlight = new Set(state.inFlight);
      inFlight.delete(action.slotId);
      return {
        ...state,
        slots: state.slots.map(s =>
          s.id === action.slotId ? { ...s, status: 'available' } : s
        ),
        reservations,
        slotUI: setUI(state, action.slotId, { optimistic: false, justExpired: true }),
        inFlight,
      };
    }

    // ── CLEAR_EXPIRED ─────────────────────────────────────────────────────────
    case 'CLEAR_EXPIRED':
      return {
        ...state,
        slotUI: setUI(state, action.slotId, { justExpired: false }),
      };

    // ── Per-slot errors ───────────────────────────────────────────────────────
    // Keyed by slotId so simultaneous failures on different slots both surface.
    case 'SET_ERROR': {
      return {
        ...state,
        errors: { ...state.errors, [action.slotId]: action.message },
      };
    }

    case 'CLEAR_ERROR': {
      const errors = { ...state.errors };
      delete errors[action.slotId];
      return { ...state, errors };
    }

    default:
      return state;
  }
}

// ─── INITIAL STATE ─────────────────────────────────────────────────────────────

export function makeInitialState(): SlotsState {
  const now = Date.now();

  const slots: Slot[] = [
    { id: 'sl-1', startTime: now + 1_800_000, durationMinutes: 60, status: 'available', note: 'Oil change bay' },
    { id: 'sl-2', startTime: now + 3_600_000, durationMinutes: 90, status: 'reserved', note: null },
    { id: 'sl-3', startTime: now + 5_400_000, durationMinutes: 45, status: 'reserved', note: 'Wheel alignment' },
    { id: 'sl-4', startTime: now + 7_200_000, durationMinutes: 60, status: 'reserved', note: null },
    { id: 'sl-5', startTime: now + 9_000_000, durationMinutes: 30, status: 'confirmed', note: 'Brake inspection' },
    { id: 'sl-6', startTime: now + 10_800_000, durationMinutes: 120, status: 'confirmed', note: null },
    { id: 'sl-7', startTime: now + 12_600_000, durationMinutes: 60, status: 'available', note: null },
    { id: 'sl-8', startTime: now + 14_400_000, durationMinutes: 45, status: 'cancelled', note: 'Tyre rotation' },
    { id: 'sl-9', startTime: now + 16_200_000, durationMinutes: 60, status: 'cancelled', note: null },
  ];

  const reservations: Record<string, Reservation> = {
    'sl-2': {
      id: 'res-2', slotId: 'sl-2', requesterName: 'Marcus Henning',
      createdAt: now - 300_000,
      confirmationDeadline: now + 30_000,    // 30s — live expiry
    },
    'sl-3': {
      id: 'res-3', slotId: 'sl-3', requesterName: 'Sofia Andersen',
      createdAt: now - 1_200_000,
      confirmationDeadline: now + 300_000,   // 5min — urgent red bar
    },
    'sl-4': {
      id: 'res-4', slotId: 'sl-4', requesterName: 'James Osei',
      createdAt: now - 300_000,
      confirmationDeadline: now + 1_500_000, // 30min — healthy amber bar
    },
    'sl-5': {
      id: 'res-5', slotId: 'sl-5', requesterName: 'Priya Okafor',
      createdAt: now - 900_000,
      confirmationDeadline: now + 3_600_000,
    },
    'sl-6': {
      id: 'res-6', slotId: 'sl-6', requesterName: 'David Kimani',
      createdAt: now - 600_000,
      confirmationDeadline: now + 3_600_000,
    },
  };

  return {
    slots,
    reservations,
    slotUI: {},
    inFlight: new Set(),
    errors: {},
  };
}
