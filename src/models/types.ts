// ─── DOMAIN MODEL ─────────────────────────────────────────────────────────────
//
// These types represent what the server persists. No UI state here.
//
// Reservation lifecycle (one-way — cannot go backwards):
//   available → reserved → confirmed
//                        → cancelled
//
// REOPEN: An operator can reopen a cancelled slot. The cancelled reservation
// stays cancelled (history preserved). The slot resets to available for a
// brand-new booking. This is not reversing the state machine — it is clearing
// the physical time slot for a fresh reservation cycle.

export type SlotStatus = 'available' | 'reserved' | 'confirmed' | 'cancelled';

export type ViewerRole = 'operator' | 'requester';

/** Pure domain object — only fields a server would store or return. */
export interface Slot {
  id: string;
  startTime: number;        // Unix ms
  durationMinutes: number;
  status: SlotStatus;
  note: string | null;
}

export interface Reservation {
  id: string;
  slotId: string;
  requesterName: string;
  createdAt: number;             // Unix ms
  confirmationDeadline: number;  // Unix ms — operator must act before this
}

// ─── UI STATE ─────────────────────────────────────────────────────────────────
//
// Kept strictly separate from the domain model.
// Lives in the reducer as a parallel map keyed by slotId.
// Never sent to a server. Never persisted.

export interface SlotUIState {
  /** True while an optimistic mutation is in-flight — dims the card */
  optimistic: boolean;
  /** True for 3s after deadline expiry — shows the expiry message */
  justExpired: boolean;
}

export const defaultSlotUIState: SlotUIState = {
  optimistic: false,
  justExpired: false,
};

// ─── VIEW STATE ────────────────────────────────────────────────────────────────
//
// 5 meaningful view-state kinds — not a switch on every permutation.
// Components branch ONLY on ViewStateKind, never on SlotStatus.

export type ViewStateKind =
  | 'OPEN'       // available — requester can reserve
  | 'PENDING'    // reserved — awaiting operator decision
  | 'CONFIRMED'  // confirmed — terminal for this reservation
  | 'CANCELLED'  // cancelled — reservation terminal; operator can reopen slot
  | 'EXPIRED';   // deadline passed — displayed briefly before slot reverts to OPEN

export interface SlotAction {
  id: 'reserve' | 'confirm' | 'cancel' | 'reopen';
  label: string;
  variant: 'primary' | 'success' | 'danger' | 'default';
}

export interface SlotViewState {
  kind: ViewStateKind;
  badge: string;
  headline: string;
  subline: string | null;
  actions: SlotAction[];
  showRequesterName: boolean;
  requesterName: string | null;
  /** Only present when kind === 'PENDING' */
  deadlineMs?: number | null;
  deadlinePct?: number | null;
}
