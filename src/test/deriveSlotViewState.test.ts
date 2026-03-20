import { describe, it, expect } from 'vitest';
import { deriveSlotViewState } from '../models/deriveSlotViewState';
import { defaultSlotUIState } from '../models/types';
import type { Slot, Reservation, SlotUIState } from '../models/types';

// ─── FIXTURES ──────────────────────────────────────────────────────────────────

const NOW = 1_000_000;
const FUTURE = NOW + 60_000;
const PAST = NOW - 1;
const CREATED_AT = NOW - 120_000;

function mkSlot(status: Slot['status'], extra: Partial<Slot> = {}): Slot {
  return { id: 's1', startTime: NOW + 3_600_000, durationMinutes: 60, status, note: null, ...extra };
}

function mkRes(deadline = FUTURE): Reservation {
  return { id: 'r1', slotId: 's1', requesterName: 'Alice', createdAt: CREATED_AT, confirmationDeadline: deadline };
}

function mkUI(overrides: Partial<SlotUIState> = {}): SlotUIState {
  return { ...defaultSlotUIState, ...overrides };
}

// Shorthand: derive with default UI state (no optimistic/expired flags)
function derive(slot: Slot, res: Reservation | null, role: 'operator' | 'requester', now = NOW) {
  return deriveSlotViewState(slot, res, defaultSlotUIState, role, now);
}

// ─── AVAILABLE ─────────────────────────────────────────────────────────────────

describe('available slot', () => {
  it('returns OPEN for requester', () => {
    expect(derive(mkSlot('available'), null, 'requester').kind).toBe('OPEN');
  });

  it('returns OPEN for operator', () => {
    expect(derive(mkSlot('available'), null, 'operator').kind).toBe('OPEN');
  });

  it('badge is "available"', () => {
    expect(derive(mkSlot('available'), null, 'operator').badge).toBe('available');
  });

  it('gives requester exactly one reserve action with primary variant', () => {
    const v = derive(mkSlot('available'), null, 'requester');
    expect(v.actions).toHaveLength(1);
    expect(v.actions[0].id).toBe('reserve');
    expect(v.actions[0].variant).toBe('primary');
    expect(v.actions[0].label.length).toBeGreaterThan(0);
  });

  it('gives operator no actions', () => {
    expect(derive(mkSlot('available'), null, 'operator').actions).toHaveLength(0);
  });

  it('hides requester name for both roles', () => {
    const op = derive(mkSlot('available'), null, 'operator');
    const rq = derive(mkSlot('available'), null, 'requester');
    expect(op.requesterName).toBeNull();
    expect(rq.requesterName).toBeNull();
    expect(op.showRequesterName).toBe(false);
    expect(rq.showRequesterName).toBe(false);
  });

  it('has null subline', () => {
    expect(derive(mkSlot('available'), null, 'requester').subline).toBeNull();
  });
});

// ─── RESERVED — before deadline ────────────────────────────────────────────────

describe('reserved slot — before deadline', () => {
  it('returns PENDING for both roles', () => {
    expect(derive(mkSlot('reserved'), mkRes(), 'operator').kind).toBe('PENDING');
    expect(derive(mkSlot('reserved'), mkRes(), 'requester').kind).toBe('PENDING');
  });

  it('badge is "reserved"', () => {
    expect(derive(mkSlot('reserved'), mkRes(), 'operator').badge).toBe('reserved');
  });

  it('operator headline contains requester name', () => {
    const v = derive(mkSlot('reserved'), mkRes(), 'operator');
    expect(v.headline).toContain('Alice');
    expect(v.showRequesterName).toBe(true);
    expect(v.requesterName).toBe('Alice');
  });

  it('requester sees "Pending confirmation" — NOT the name', () => {
    const v = derive(mkSlot('reserved'), mkRes(), 'requester');
    expect(v.headline).toBe('Pending confirmation');
    expect(v.showRequesterName).toBe(false);
    expect(v.requesterName).toBeNull();
    expect(v.headline).not.toContain('Alice');
  });

  it('operator gets confirm + cancel with correct variants and labels', () => {
    const v = derive(mkSlot('reserved'), mkRes(), 'operator');
    const confirm = v.actions.find(a => a.id === 'confirm')!;
    const cancel = v.actions.find(a => a.id === 'cancel')!;
    expect(confirm.variant).toBe('success');
    expect(confirm.label.length).toBeGreaterThan(0);
    expect(cancel.variant).toBe('danger');
    expect(cancel.label.length).toBeGreaterThan(0);
  });

  it('requester gets no actions', () => {
    expect(derive(mkSlot('reserved'), mkRes(), 'requester').actions).toHaveLength(0);
  });

  it('operator subline tells them to act', () => {
    const v = derive(mkSlot('reserved'), mkRes(), 'operator');
    expect(v.subline).not.toBeNull();
    expect(v.subline!.toLowerCase()).toContain('confirm');
  });

  it('requester subline tells them to wait on operator', () => {
    const v = derive(mkSlot('reserved'), mkRes(), 'requester');
    expect(v.subline).not.toBeNull();
    expect(v.subline!.toLowerCase()).toContain('operator');
  });

  it('operator and requester sublines are different', () => {
    const op = derive(mkSlot('reserved'), mkRes(), 'operator');
    const rq = derive(mkSlot('reserved'), mkRes(), 'requester');
    expect(op.subline).not.toBe(rq.subline);
  });

  it('deadlineMs equals confirmationDeadline - now', () => {
    const v = derive(mkSlot('reserved'), mkRes(NOW + 45_000), 'operator');
    expect(v.deadlineMs).toBe(45_000);
  });

  it('deadlinePct is 100 at moment of creation', () => {
    const res: Reservation = { ...mkRes(), createdAt: NOW, confirmationDeadline: NOW + 60_000 };
    const v = derive(mkSlot('reserved'), res, 'operator');
    expect(v.deadlinePct).toBe(100);
  });

  it('deadlinePct is 50 at exact midpoint', () => {
    const total = 60_000;
    const res: Reservation = {
      id: 'r1', slotId: 's1', requesterName: 'Alice',
      createdAt: NOW - total / 2, confirmationDeadline: NOW + total / 2,
    };
    const v = derive(mkSlot('reserved'), res, 'operator');
    expect(v.deadlinePct).toBe(50);
  });

  it('deadlinePct clamped 0–100', () => {
    const v = derive(mkSlot('reserved'), mkRes(), 'operator');
    expect(v.deadlinePct).toBeGreaterThanOrEqual(0);
    expect(v.deadlinePct).toBeLessThanOrEqual(100);
  });

  it('deadlinePct is 0 when createdAt === confirmationDeadline (division by zero guard)', () => {
    const res: Reservation = { ...mkRes(), createdAt: FUTURE, confirmationDeadline: FUTURE };
    const v = derive(mkSlot('reserved'), res, 'operator');
    expect(v.deadlinePct).toBe(0);
    expect(Number.isNaN(v.deadlinePct)).toBe(false);
  });

  it('deadlinePct clamps to 100 when clock skew causes remaining > total', () => {
    const res: Reservation = {
      id: 'r1', slotId: 's1', requesterName: 'Alice',
      createdAt: NOW + 10_000, confirmationDeadline: NOW + 60_000,
    };
    const v = derive(mkSlot('reserved'), res, 'operator');
    expect(v.deadlinePct).toBeLessThanOrEqual(100);
    expect(Number.isNaN(v.deadlinePct)).toBe(false);
  });
});

// ─── RESERVED with no reservation object ──────────────────────────────────────

describe('reserved slot with no reservation (defensive)', () => {
  it('falls back to OPEN rather than crashing', () => {
    expect(derive(mkSlot('reserved'), null, 'operator').kind).toBe('OPEN');
  });

  it('requester gets reserve action on orphaned slot', () => {
    expect(derive(mkSlot('reserved'), null, 'requester').actions[0]?.id).toBe('reserve');
  });
});

// ─── EXPIRED — deadline passed while status still reserved ────────────────────

describe('expired: deadline passed, status still reserved', () => {
  it('returns EXPIRED when deadline < now', () => {
    expect(derive(mkSlot('reserved'), mkRes(PAST), 'requester').kind).toBe('EXPIRED');
  });

  it('badge is "expired"', () => {
    expect(derive(mkSlot('reserved'), mkRes(PAST), 'operator').badge).toBe('expired');
  });

  it('is PENDING at exactly deadline ms', () => {
    expect(derive(mkSlot('reserved'), mkRes(NOW), 'requester').kind).toBe('PENDING');
  });

  it('is EXPIRED 1ms after deadline', () => {
    expect(derive(mkSlot('reserved'), mkRes(NOW - 1), 'requester').kind).toBe('EXPIRED');
  });

  it('operator and requester see different headlines', () => {
    const op = derive(mkSlot('reserved'), mkRes(PAST), 'operator');
    const rq = derive(mkSlot('reserved'), mkRes(PAST), 'requester');
    expect(op.headline).not.toBe(rq.headline);
    expect(op.headline.toLowerCase()).toContain('expir');
    expect(rq.headline.toLowerCase()).toContain('expir');
  });

  it('no actions for either role', () => {
    expect(derive(mkSlot('reserved'), mkRes(PAST), 'operator').actions).toHaveLength(0);
    expect(derive(mkSlot('reserved'), mkRes(PAST), 'requester').actions).toHaveLength(0);
  });

  it('requester name hidden from both roles', () => {
    const op = derive(mkSlot('reserved'), mkRes(PAST), 'operator');
    expect(op.showRequesterName).toBe(false);
    expect(op.requesterName).toBeNull();
  });
});

// ─── EXPIRED via justExpired UI flag ─────────────────────────────────────────

describe('expired via justExpired UI flag (slot reverted to available by reducer)', () => {
  it('returns EXPIRED even though status is available', () => {
    const v = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'requester', NOW);
    expect(v.kind).toBe('EXPIRED');
  });

  it('badge is "expired"', () => {
    const v = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'operator', NOW);
    expect(v.badge).toBe('expired');
  });

  it('wins over reserved status', () => {
    const v = deriveSlotViewState(mkSlot('reserved'), mkRes(), mkUI({ justExpired: true }), 'requester', NOW);
    expect(v.kind).toBe('EXPIRED');
  });

  it('wins over confirmed status', () => {
    const v = deriveSlotViewState(mkSlot('confirmed'), mkRes(), mkUI({ justExpired: true }), 'operator', NOW);
    expect(v.kind).toBe('EXPIRED');
  });

  it('wins even when deadline has not passed', () => {
    const v = deriveSlotViewState(mkSlot('available'), mkRes(NOW + 9999), mkUI({ justExpired: true }), 'requester', NOW);
    expect(v.kind).toBe('EXPIRED');
  });

  it('no actions for either role', () => {
    const op = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'operator', NOW);
    const rq = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'requester', NOW);
    expect(op.actions).toHaveLength(0);
    expect(rq.actions).toHaveLength(0);
  });

  it('both roles see role-appropriate headlines', () => {
    const op = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'operator', NOW);
    const rq = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'requester', NOW);
    expect(op.headline).not.toBe(rq.headline);
    expect(op.headline.toLowerCase()).toContain('expir');
    expect(rq.headline.toLowerCase()).toContain('expir');
  });

  it('subline tells user slot is available again', () => {
    const v = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'requester', NOW);
    expect(v.subline?.toLowerCase()).toContain('available');
  });
});

// ─── CONFIRMED ────────────────────────────────────────────────────────────────

describe('confirmed slot', () => {
  it('returns CONFIRMED for both roles', () => {
    expect(derive(mkSlot('confirmed'), mkRes(), 'operator').kind).toBe('CONFIRMED');
    expect(derive(mkSlot('confirmed'), mkRes(), 'requester').kind).toBe('CONFIRMED');
  });

  it('badge is "confirmed"', () => {
    expect(derive(mkSlot('confirmed'), mkRes(), 'operator').badge).toBe('confirmed');
  });

  it('operator headline contains requester name', () => {
    const v = derive(mkSlot('confirmed'), mkRes(), 'operator');
    expect(v.headline).toContain('Alice');
    expect(v.showRequesterName).toBe(true);
    expect(v.requesterName).toBe('Alice');
  });

  it('requester does not see requester name', () => {
    const v = derive(mkSlot('confirmed'), mkRes(), 'requester');
    expect(v.requesterName).toBeNull();
    expect(v.showRequesterName).toBe(false);
  });

  it('operator can cancel with danger variant and non-empty label', () => {
    const v = derive(mkSlot('confirmed'), mkRes(), 'operator');
    expect(v.actions).toHaveLength(1);
    expect(v.actions[0].id).toBe('cancel');
    expect(v.actions[0].variant).toBe('danger');
    expect(v.actions[0].label.length).toBeGreaterThan(0);
  });

  it('requester has no actions', () => {
    expect(derive(mkSlot('confirmed'), mkRes(), 'requester').actions).toHaveLength(0);
  });

  it('confirmed with no reservation — requesterName is null, headline still defined', () => {
    const v = derive(mkSlot('confirmed'), null, 'operator');
    expect(v.kind).toBe('CONFIRMED');
    expect(typeof v.headline).toBe('string');
    expect(v.requesterName).toBeNull();
    expect(v.showRequesterName).toBe(true);
  });

  it('has a subline', () => {
    expect(derive(mkSlot('confirmed'), mkRes(), 'requester').subline).not.toBeNull();
  });
});

// ─── CANCELLED ────────────────────────────────────────────────────────────────

describe('cancelled slot', () => {
  it('returns CANCELLED for both roles', () => {
    expect(derive(mkSlot('cancelled'), null, 'operator').kind).toBe('CANCELLED');
    expect(derive(mkSlot('cancelled'), null, 'requester').kind).toBe('CANCELLED');
  });

  it('badge is "cancelled"', () => {
    expect(derive(mkSlot('cancelled'), null, 'operator').badge).toBe('cancelled');
  });

  it('operator gets reopen action with default variant and non-empty label', () => {
    const v = derive(mkSlot('cancelled'), null, 'operator');
    expect(v.actions).toHaveLength(1);
    expect(v.actions[0].id).toBe('reopen');
    expect(v.actions[0].variant).toBe('default');
    expect(v.actions[0].label.length).toBeGreaterThan(0);
  });

  it('requester gets no actions', () => {
    expect(derive(mkSlot('cancelled'), null, 'requester').actions).toHaveLength(0);
  });

  it('operator subline hints at reopen', () => {
    const v = derive(mkSlot('cancelled'), null, 'operator');
    expect(v.subline).not.toBeNull();
    expect(v.subline?.toLowerCase()).toContain('reopen');
  });

  it('requester sees null subline', () => {
    expect(derive(mkSlot('cancelled'), null, 'requester').subline).toBeNull();
  });

  it('requester name not shown', () => {
    const v = derive(mkSlot('cancelled'), mkRes(), 'operator');
    expect(v.showRequesterName).toBe(false);
    expect(v.requesterName).toBeNull();
  });
});

// ─── RETURN SHAPE COMPLETENESS ────────────────────────────────────────────────

describe('return shape — required fields always present', () => {
  const cases: Array<[Slot['status'], Reservation | null]> = [
    ['available', null],
    ['reserved', mkRes()],
    ['confirmed', mkRes()],
    ['cancelled', null],
  ];

  for (const [status, res] of cases) {
    for (const role of ['operator', 'requester'] as const) {
      it(`${status}/${role} has kind, badge, headline, subline, actions, showRequesterName, requesterName`, () => {
        const v = derive(mkSlot(status), res, role);
        expect(typeof v.kind).toBe('string');
        expect(typeof v.badge).toBe('string');
        expect(typeof v.headline).toBe('string');
        expect('subline' in v).toBe(true);
        expect(Array.isArray(v.actions)).toBe(true);
        expect(typeof v.showRequesterName).toBe('boolean');
        expect('requesterName' in v).toBe(true);
      });
    }
  }
});

// ─── ROLE SYMMETRY — same shape, different values ────────────────────────────
// Brief: "handle both views from a single data shape"

describe('role symmetry — both roles return the same shape keys', () => {
  it('reserved slot returns same keys for both roles', () => {
    const op = derive(mkSlot('reserved'), mkRes(), 'operator');
    const rq = derive(mkSlot('reserved'), mkRes(), 'requester');
    expect(Object.keys(op).sort()).toEqual(Object.keys(rq).sort());
  });

  it('confirmed slot returns same keys for both roles', () => {
    const op = derive(mkSlot('confirmed'), mkRes(), 'operator');
    const rq = derive(mkSlot('confirmed'), mkRes(), 'requester');
    expect(Object.keys(op).sort()).toEqual(Object.keys(rq).sort());
  });
});

// ─── UI STATE IS SEPARATE FROM DOMAIN STATE ───────────────────────────────────
// The Slot type is pure domain — UI flags live in SlotUIState separately.

describe('UI state independence', () => {
  it('optimistic UI flag does not affect view kind derivation', () => {
    // A confirmed slot with optimistic=true is still CONFIRMED
    const withOptimistic = deriveSlotViewState(mkSlot('confirmed'), mkRes(), mkUI({ optimistic: true }), 'operator', NOW);
    const withoutOptimistic = deriveSlotViewState(mkSlot('confirmed'), mkRes(), mkUI({ optimistic: false }), 'operator', NOW);
    expect(withOptimistic.kind).toBe('CONFIRMED');
    expect(withoutOptimistic.kind).toBe('CONFIRMED');
  });

  it('justExpired overrides domain status — UI state drives view when set', () => {
    const v = deriveSlotViewState(mkSlot('available'), null, mkUI({ justExpired: true }), 'requester', NOW);
    expect(v.kind).toBe('EXPIRED');
  });

  it('defaultSlotUIState has no flags set', () => {
    expect(defaultSlotUIState.optimistic).toBe(false);
    expect(defaultSlotUIState.justExpired).toBe(false);
  });
});
