import { describe, it, expect } from 'vitest';
import { slotsReducer, makeInitialState } from '../store/slotsReducer';
import type { SlotsState } from '../store/slotsReducer';
import type { Slot, Reservation, SlotUIState } from '../models/types';
import { defaultSlotUIState } from '../models/types';
// ─── FIXTURES ──────────────────────────────────────────────────────────────────
const NOW = 1_000_000;
function mkSlot(o: Partial<Slot> = {}): Slot {
  return { id: 'sl-1', startTime: NOW + 3_600_000, durationMinutes: 60, status: 'available', note: null, ...o };
}
function mkRes(o: Partial<Reservation> = {}): Reservation {
  return { id: 'res-1', slotId: 'sl-1', requesterName: 'Alice', createdAt: NOW - 60_000, confirmationDeadline: NOW + 60_000, ...o };
}
function mkState(slot: Partial<Slot> = {}, withRes = false, ui: Partial<SlotUIState> = {}): SlotsState {
  return {
    slots: [mkSlot(slot)],
    reservations: withRes ? { 'sl-1': mkRes() } : {},
    slotUI: Object.keys(ui).length > 0 ? { 'sl-1': { ...defaultSlotUIState, ...ui } } : {},
    inFlight: new Set(),
    errors: {},
  };
}
function getUI(state: SlotsState, slotId = 'sl-1'): SlotUIState {
  return state.slotUI[slotId] ?? defaultSlotUIState;
}
// ─── ROLLBACK — most important, read first ────────────────────────────────────
describe('ROLLBACK', () => {
  it('restores slot to exact previous status', () => {
    const prevSlot = mkSlot({ status: 'reserved' });
    const next = slotsReducer(
      mkState({ status: 'confirmed' }, false, { optimistic: true }),
      { type: 'ROLLBACK', slotId: 'sl-1', prevSlot, prevReservation: null }
    );
    expect(next.slots[0].status).toBe('reserved');
  });
  it('clears optimistic UI flag', () => {
    const prevSlot = mkSlot({ status: 'reserved' });
    const next = slotsReducer(
      mkState({ status: 'confirmed' }, false, { optimistic: true }),
      { type: 'ROLLBACK', slotId: 'sl-1', prevSlot, prevReservation: null }
    );
    expect(getUI(next).optimistic).toBe(false);
  });
  it('restores reservation when prevReservation provided', () => {
    const prevReservation = mkRes();
    const next = slotsReducer(
      mkState({ status: 'cancelled' }, false, { optimistic: true }),
      { type: 'ROLLBACK', slotId: 'sl-1', prevSlot: mkSlot({ status: 'reserved' }), prevReservation }
    );
    expect(next.reservations['sl-1']).toEqual(prevReservation);
  });
  it('removes reservation when prevReservation is null', () => {
    const next = slotsReducer(
      mkState({ status: 'cancelled' }, true, { optimistic: true }),
      { type: 'ROLLBACK', slotId: 'sl-1', prevSlot: mkSlot({ status: 'available' }), prevReservation: null }
    );
    expect(next.reservations['sl-1']).toBeUndefined();
  });
  it('snapshot travels in the action — not stored on state', () => {
    // The rollback snapshot lives in the ROLLBACK action payload, not on state.
    // This means it can never go stale and cannot be accidentally cleared.
    const prevSlot = mkSlot({ status: 'reserved' });
    const state: SlotsState = {
      ...mkState({ status: 'confirmed' }),
    };
    const next = slotsReducer(state, { type: 'ROLLBACK', slotId: 'sl-1', prevSlot, prevReservation: null });
    // The snapshot was applied correctly
    expect(next.slots[0].status).toBe('reserved');
    // SlotsState has no _rollbackPayload field — snapshot lives in the action
    expect('_rollbackPayload' in next).toBe(false);
  });
  it('removes slotId from inFlight', () => {
    const state: SlotsState = { ...mkState({ status: 'confirmed' }), inFlight: new Set(['sl-1']) };
    const next = slotsReducer(state, {
      type: 'ROLLBACK', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: null,
    });
    expect(next.inFlight.has('sl-1')).toBe(false);
  });
  it('does not touch other slots', () => {
    const state: SlotsState = {
      ...mkState({ status: 'confirmed' }),
      slots: [mkSlot({ status: 'confirmed' }), mkSlot({ id: 'sl-2', status: 'confirmed' })],
    };
    const next = slotsReducer(state, {
      type: 'ROLLBACK', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: null,
    });
    expect(next.slots.find(s => s.id === 'sl-2')?.status).toBe('confirmed');
  });
  it('does not touch other reservations', () => {
    const state: SlotsState = {
      slots: [mkSlot({ status: 'confirmed' })],
      reservations: { 'sl-1': mkRes(), 'sl-99': mkRes({ id: 'res-99', slotId: 'sl-99' }) },
      slotUI: {},
      inFlight: new Set(['sl-1']),
      errors: {},
    };
    const next = slotsReducer(state, {
      type: 'ROLLBACK', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: null,
    });
    expect(next.reservations['sl-99']).toBeDefined();
  });
  it('full round-trip: CONFIRM_OPTIMISTIC → ROLLBACK restores exactly', () => {
    const original = mkState({ status: 'reserved' }, true);
    const prevSlot = { ...original.slots[0] };
    const prevRes = { ...original.reservations['sl-1'] };
    const afterOptimistic = slotsReducer(original, {
      type: 'CONFIRM_OPTIMISTIC', slotId: 'sl-1', prevSlot, prevReservation: prevRes,
    });
    expect(afterOptimistic.slots[0].status).toBe('confirmed');
    expect(getUI(afterOptimistic).optimistic).toBe(true);
    expect(afterOptimistic.inFlight.has('sl-1')).toBe(true);
    const afterRollback = slotsReducer(afterOptimistic, {
      type: 'ROLLBACK', slotId: 'sl-1', prevSlot, prevReservation: prevRes,
    });
    expect(afterRollback.slots[0].status).toBe('reserved');
    expect(getUI(afterRollback).optimistic).toBe(false);
    expect(afterRollback.reservations['sl-1']).toEqual(prevRes);
    expect(afterRollback.inFlight.has('sl-1')).toBe(false);
  });
  it('full round-trip: CANCEL_OPTIMISTIC → ROLLBACK restores reservation', () => {
    const original = mkState({ status: 'reserved' }, true);
    const prevSlot = { ...original.slots[0] };
    const prevRes = { ...original.reservations['sl-1'] };
    const afterOptimistic = slotsReducer(original, {
      type: 'CANCEL_OPTIMISTIC', slotId: 'sl-1', prevSlot, prevReservation: prevRes,
    });
    expect(afterOptimistic.reservations['sl-1']).toBeUndefined();
    const afterRollback = slotsReducer(afterOptimistic, {
      type: 'ROLLBACK', slotId: 'sl-1', prevSlot, prevReservation: prevRes,
    });
    expect(afterRollback.slots[0].status).toBe('reserved');
    expect(afterRollback.reservations['sl-1']).toEqual(prevRes);
    expect(afterRollback.inFlight.has('sl-1')).toBe(false);
  });
});
// ─── UI STATE SEPARATION ──────────────────────────────────────────────────────
// Domain state (Slot) and UI state (SlotUIState) must not bleed into each other.
describe('domain/UI state separation', () => {
  it('Slot objects in state have no optimistic or justExpired fields', () => {
    const state = mkState({ status: 'available' });
    const slot = state.slots[0];
    expect('_optimistic' in slot).toBe(false);
    expect('_justExpired' in slot).toBe(false);
    expect('optimistic' in slot).toBe(false);
    expect('justExpired' in slot).toBe(false);
  });
  it('CONFIRM_OPTIMISTIC sets optimistic in slotUI, not on the slot', () => {
    const state = mkState({ status: 'reserved' }, true);
    const next = slotsReducer(state, {
      type: 'CONFIRM_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: mkRes(),
    });
    expect('optimistic' in next.slots[0]).toBe(false);
    expect(getUI(next).optimistic).toBe(true);
  });
  it('EXPIRE_SLOT sets justExpired in slotUI, not on the slot', () => {
    const state = mkState({ status: 'reserved' }, true);
    const next = slotsReducer(state, { type: 'EXPIRE_SLOT', slotId: 'sl-1' });
    expect('justExpired' in next.slots[0]).toBe(false);
    expect(getUI(next).justExpired).toBe(true);
  });
  it('SETTLE_OPTIMISTIC clears optimistic in slotUI without touching slot', () => {
    const state: SlotsState = {
      ...mkState({ status: 'confirmed' }, false, { optimistic: true }),
      inFlight: new Set(['sl-1']),
    };
    const next = slotsReducer(state, { type: 'SETTLE_OPTIMISTIC', slotId: 'sl-1' });
    expect(getUI(next).optimistic).toBe(false);
    expect(next.slots[0].status).toBe('confirmed'); // slot unchanged
  });
});
// ─── inFlight lock ────────────────────────────────────────────────────────────
describe('inFlight lock', () => {
  it('CONFIRM_OPTIMISTIC adds slotId to inFlight', () => {
    const next = slotsReducer(mkState({ status: 'reserved' }, true), {
      type: 'CONFIRM_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: mkRes(),
    });
    expect(next.inFlight.has('sl-1')).toBe(true);
  });
  it('CANCEL_OPTIMISTIC adds slotId to inFlight', () => {
    const next = slotsReducer(mkState({ status: 'reserved' }, true), {
      type: 'CANCEL_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: mkRes(),
    });
    expect(next.inFlight.has('sl-1')).toBe(true);
  });
  it('SETTLE_OPTIMISTIC removes slotId from inFlight', () => {
    const state: SlotsState = { ...mkState({ status: 'confirmed' }), inFlight: new Set(['sl-1']) };
    expect(slotsReducer(state, { type: 'SETTLE_OPTIMISTIC', slotId: 'sl-1' }).inFlight.has('sl-1')).toBe(false);
  });
  it('EXPIRE_SLOT clears inFlight lock', () => {
    const state: SlotsState = { ...mkState({ status: 'reserved' }, true), inFlight: new Set(['sl-1']) };
    expect(slotsReducer(state, { type: 'EXPIRE_SLOT', slotId: 'sl-1' }).inFlight.has('sl-1')).toBe(false);
  });
  it('rolling back one slot does not release another', () => {
    const state: SlotsState = {
      slots: [mkSlot({ id: 'sl-1', status: 'confirmed' }), mkSlot({ id: 'sl-2', status: 'confirmed' })],
      reservations: {}, slotUI: {}, inFlight: new Set(['sl-1', 'sl-2']),
      errors: {},
    };
    const next = slotsReducer(state, {
      type: 'ROLLBACK', slotId: 'sl-1',
      prevSlot: mkSlot({ id: 'sl-1', status: 'reserved' }), prevReservation: null,
    });
    expect(next.inFlight.has('sl-1')).toBe(false);
    expect(next.inFlight.has('sl-2')).toBe(true);
  });
  it('settling one slot does not settle another', () => {
    const state: SlotsState = {
      slots: [mkSlot({ id: 'sl-1', status: 'confirmed' }), mkSlot({ id: 'sl-2', status: 'confirmed' })],
      reservations: {}, slotUI: { 'sl-1': { optimistic: true, justExpired: false }, 'sl-2': { optimistic: true, justExpired: false } },
      inFlight: new Set(['sl-1', 'sl-2']), errors: {},
    };
    const next = slotsReducer(state, { type: 'SETTLE_OPTIMISTIC', slotId: 'sl-1' });
    expect(getUI(next, 'sl-1').optimistic).toBe(false);
    expect(getUI(next, 'sl-2').optimistic).toBe(true);
    expect(next.inFlight.has('sl-2')).toBe(true);
  });
  it('inFlight Set immutability — CONFIRM_OPTIMISTIC creates a new Set', () => {
    const state = mkState({ status: 'reserved' }, true);
    const originalSet = state.inFlight;
    slotsReducer(state, {
      type: 'CONFIRM_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: mkRes(),
    });
    expect(originalSet.has('sl-1')).toBe(false); // original untouched
  });
});
// ─── RESERVE ──────────────────────────────────────────────────────────────────
describe('RESERVE', () => {
  it('sets status to reserved', () => {
    const next = slotsReducer(mkState(), { type: 'RESERVE', slotId: 'sl-1', reservation: mkRes() });
    expect(next.slots[0].status).toBe('reserved');
  });
  it('stores reservation keyed by slotId', () => {
    const res = mkRes();
    const next = slotsReducer(mkState(), { type: 'RESERVE', slotId: 'sl-1', reservation: res });
    expect(next.reservations['sl-1']).toEqual(res);
  });
  it('overwrites an existing reservation after reopen (rebook flow)', () => {
    // Slot must be available to accept a reservation — enforced by state machine
    const newRes = mkRes({ id: 'res-new', createdAt: NOW + 1_000 });
    const state = mkState({ status: 'available' });
    const next = slotsReducer(state, { type: 'RESERVE', slotId: 'sl-1', reservation: newRes });
    expect(next.reservations['sl-1'].id).toBe('res-new');
  });
  it('does not affect other slots', () => {
    const state: SlotsState = { ...mkState(), slots: [mkSlot(), mkSlot({ id: 'sl-2' })] };
    const next = slotsReducer(state, { type: 'RESERVE', slotId: 'sl-1', reservation: mkRes() });
    expect(next.slots.find(s => s.id === 'sl-2')?.status).toBe('available');
  });
});
// ─── EXPIRE / CLEAR_EXPIRED ───────────────────────────────────────────────────
describe('EXPIRE_SLOT', () => {
  it('reverts status to available', () => {
    expect(slotsReducer(mkState({ status: 'reserved' }, true), { type: 'EXPIRE_SLOT', slotId: 'sl-1' }).slots[0].status).toBe('available');
  });
  it('removes the reservation', () => {
    expect(slotsReducer(mkState({ status: 'reserved' }, true), { type: 'EXPIRE_SLOT', slotId: 'sl-1' }).reservations['sl-1']).toBeUndefined();
  });
  it('sets justExpired in slotUI', () => {
    const next = slotsReducer(mkState({ status: 'reserved' }, true), { type: 'EXPIRE_SLOT', slotId: 'sl-1' });
    expect(getUI(next).justExpired).toBe(true);
  });
  it('clears optimistic flag on expiry (races with in-flight mutation)', () => {
    const state: SlotsState = {
      ...mkState({ status: 'reserved' }, true), inFlight: new Set(['sl-1']),
      slotUI: { 'sl-1': { optimistic: true, justExpired: false } }
    };
    const next = slotsReducer(state, { type: 'EXPIRE_SLOT', slotId: 'sl-1' });
    expect(getUI(next).optimistic).toBe(false);
    expect(next.inFlight.has('sl-1')).toBe(false);
  });
  it('idempotent: double-fire does not corrupt state', () => {
    const state = mkState({ status: 'reserved' }, true);
    const once = slotsReducer(state, { type: 'EXPIRE_SLOT', slotId: 'sl-1' });
    const twice = slotsReducer(once, { type: 'EXPIRE_SLOT', slotId: 'sl-1' });
    expect(twice.slots[0].status).toBe('available');
    expect(twice.reservations['sl-1']).toBeUndefined();
  });
});
describe('CLEAR_EXPIRED', () => {
  it('clears justExpired in slotUI', () => {
    const state = mkState({ status: 'available' }, false, { justExpired: true });
    const next = slotsReducer(state, { type: 'CLEAR_EXPIRED', slotId: 'sl-1' });
    expect(getUI(next).justExpired).toBe(false);
  });
  it('does not change slot status', () => {
    const next = slotsReducer(mkState({ status: 'available' }, false, { justExpired: true }), { type: 'CLEAR_EXPIRED', slotId: 'sl-1' });
    expect(next.slots[0].status).toBe('available');
  });
  it('full cycle: EXPIRE → CLEAR_EXPIRED yields clean available slot', () => {
    const expired = slotsReducer(mkState({ status: 'reserved' }, true), { type: 'EXPIRE_SLOT', slotId: 'sl-1' });
    const cleared = slotsReducer(expired, { type: 'CLEAR_EXPIRED', slotId: 'sl-1' });
    expect(cleared.slots[0].status).toBe('available');
    expect(getUI(cleared).justExpired).toBe(false);
    expect(cleared.reservations['sl-1']).toBeUndefined();
  });
});
// ─── REOPEN_SLOT ──────────────────────────────────────────────────────────────
describe('REOPEN_SLOT', () => {
  it('sets cancelled slot back to available', () => {
    expect(slotsReducer(mkState({ status: 'cancelled' }), { type: 'REOPEN_SLOT', slotId: 'sl-1' }).slots[0].status).toBe('available');
  });
  it('does NOT restore the cancelled reservation', () => {
    const state: SlotsState = { ...mkState({ status: 'cancelled' }), reservations: {} };
    expect(slotsReducer(state, { type: 'REOPEN_SLOT', slotId: 'sl-1' }).reservations['sl-1']).toBeUndefined();
  });
  it('clears optimistic and justExpired UI flags', () => {
    const state = mkState({ status: 'cancelled' }, false, { optimistic: true, justExpired: true });
    const next = slotsReducer(state, { type: 'REOPEN_SLOT', slotId: 'sl-1' });
    expect(getUI(next).optimistic).toBe(false);
    expect(getUI(next).justExpired).toBe(false);
  });
  it('full flow: cancel → reopen → rebook', () => {
    const original = mkState({ status: 'reserved' }, true);
    const prevSlot = { ...original.slots[0] };
    const prevRes = { ...original.reservations['sl-1'] };
    const cancelled = slotsReducer(original, { type: 'CANCEL_OPTIMISTIC', slotId: 'sl-1', prevSlot, prevReservation: prevRes });
    const settled = slotsReducer(cancelled, { type: 'SETTLE_OPTIMISTIC', slotId: 'sl-1' });
    expect(settled.slots[0].status).toBe('cancelled');
    const reopened = slotsReducer(settled, { type: 'REOPEN_SLOT', slotId: 'sl-1' });
    expect(reopened.slots[0].status).toBe('available');
    const newRes = mkRes({ id: 'res-new' });
    const rebooked = slotsReducer(reopened, { type: 'RESERVE', slotId: 'sl-1', reservation: newRes });
    expect(rebooked.slots[0].status).toBe('reserved');
    expect(rebooked.reservations['sl-1']).toEqual(newRes);
  });
});
// ─── STATE MACHINE ────────────────────────────────────────────────────────────
describe('state machine one-way constraint', () => {
  it('RESERVE on an already-reserved slot is rejected — state unchanged', () => {
    const state = mkState({ status: 'reserved' }, true);
    const next = slotsReducer(state, { type: 'RESERVE', slotId: 'sl-1', reservation: mkRes({ id: 'res-new' }) });
    expect(next).toBe(state); // same reference — no change
  });

  it('CONFIRM_OPTIMISTIC on available slot is rejected — cannot skip reserved', () => {
    const state = mkState({ status: 'available' });
    const next = slotsReducer(state, {
      type: 'CONFIRM_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'available' }), prevReservation: null,
    });
    expect(next).toBe(state);
    expect(next.slots[0].status).toBe('available');
  });

  it('CONFIRM_OPTIMISTIC on already-confirmed slot is rejected — no double-confirm', () => {
    const state = mkState({ status: 'confirmed' });
    const next = slotsReducer(state, {
      type: 'CONFIRM_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'confirmed' }), prevReservation: null,
    });
    expect(next).toBe(state);
  });

  it('CANCEL_OPTIMISTIC on available slot is rejected', () => {
    const state = mkState({ status: 'available' });
    const next = slotsReducer(state, {
      type: 'CANCEL_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'available' }), prevReservation: null,
    });
    expect(next).toBe(state);
  });

  it('CANCEL_OPTIMISTIC on reserved slot is allowed', () => {
    const state = mkState({ status: 'reserved' }, true);
    const next = slotsReducer(state, {
      type: 'CANCEL_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'reserved' }), prevReservation: mkRes(),
    });
    expect(next.slots[0].status).toBe('cancelled');
  });

  it('CANCEL_OPTIMISTIC on confirmed slot is allowed (operator can cancel confirmed booking)', () => {
    const state = mkState({ status: 'confirmed' }, true);
    const next = slotsReducer(state, {
      type: 'CANCEL_OPTIMISTIC', slotId: 'sl-1',
      prevSlot: mkSlot({ status: 'confirmed' }), prevReservation: mkRes(),
    });
    expect(next.slots[0].status).toBe('cancelled');
  });

  it('REOPEN_SLOT on non-cancelled slot is rejected', () => {
    const state = mkState({ status: 'available' });
    const next = slotsReducer(state, { type: 'REOPEN_SLOT', slotId: 'sl-1' });
    expect(next).toBe(state);
  });
});
// ─── IMMUTABILITY ─────────────────────────────────────────────────────────────
describe('immutability', () => {
  it('does not mutate input state', () => {
    const state = mkState({ status: 'available' });
    const before = JSON.stringify({ ...state, inFlight: [...state.inFlight] });
    slotsReducer(state, { type: 'RESERVE', slotId: 'sl-1', reservation: mkRes() });
    expect(JSON.stringify({ ...state, inFlight: [...state.inFlight] })).toBe(before);
  });
  it('returns a new slots array reference on change', () => {
    const state = mkState({ status: 'available' });
    const next = slotsReducer(state, { type: 'RESERVE', slotId: 'sl-1', reservation: mkRes() });
    expect(next.slots).not.toBe(state.slots);
  });
});
// ─── ERROR HANDLING ───────────────────────────────────────────────────────────
describe('error handling', () => {
  it('SET_ERROR stores message keyed by slotId', () => {
    const state = mkState({ status: 'reserved' }, true);
    const next = slotsReducer(state, { type: 'SET_ERROR', slotId: 'sl-1', message: 'Oops' });
    expect(next.errors['sl-1']).toBe('Oops');
    expect(next.slots[0].status).toBe('reserved');
  });

  it('two simultaneous errors on different slots both surface', () => {
    const state: SlotsState = {
      slots: [mkSlot({ id: 'sl-1', status: 'confirmed' }), mkSlot({ id: 'sl-2', status: 'cancelled' })],
      reservations: {}, slotUI: {}, inFlight: new Set(), errors: {},
    };
    const after1 = slotsReducer(state, { type: 'SET_ERROR', slotId: 'sl-1', message: 'Error A' });
    const after2 = slotsReducer(after1, { type: 'SET_ERROR', slotId: 'sl-2', message: 'Error B' });
    expect(after2.errors['sl-1']).toBe('Error A');
    expect(after2.errors['sl-2']).toBe('Error B');
  });

  it('CLEAR_ERROR removes only that slot error', () => {
    const state: SlotsState = {
      ...mkState(), errors: { 'sl-1': 'Error A', 'sl-2': 'Error B' },
    };
    const next = slotsReducer(state, { type: 'CLEAR_ERROR', slotId: 'sl-1' });
    expect(next.errors['sl-1']).toBeUndefined();
    expect(next.errors['sl-2']).toBe('Error B'); // other error preserved
  });

  it('SET_ERROR does not affect inFlight', () => {
    const state: SlotsState = { ...mkState(), inFlight: new Set(['sl-1']) };
    expect(slotsReducer(state, { type: 'SET_ERROR', slotId: 'sl-1', message: 'Oops' }).inFlight.has('sl-1')).toBe(true);
  });
});
// ─── INITIAL STATE ────────────────────────────────────────────────────────────
describe('makeInitialState', () => {
  it('returns 9 slots covering all statuses', () => {
    const state = makeInitialState();
    expect(state.slots).toHaveLength(9);
    const statuses = state.slots.map(s => s.status);
    expect(statuses).toContain('available');
    expect(statuses).toContain('reserved');
    expect(statuses).toContain('confirmed');
    expect(statuses).toContain('cancelled');
  });
  it('every reserved slot has a reservation', () => {
    const state = makeInitialState();
    state.slots.filter(s => s.status === 'reserved').forEach(s => {
      expect(state.reservations[s.id]).toBeDefined();
    });
  });
  it('starts clean: no errors, empty inFlight, empty slotUI', () => {
    const state = makeInitialState();
    expect(Object.keys(state.errors)).toHaveLength(0);
    expect(state.inFlight.size).toBe(0);
    expect(Object.keys(state.slotUI)).toHaveLength(0);
  });
  it('Slot objects have no UI flags', () => {
    makeInitialState().slots.forEach(s => {
      expect('_optimistic' in s).toBe(false);
      expect('_justExpired' in s).toBe(false);
      expect('optimistic' in s).toBe(false);
      expect('justExpired' in s).toBe(false);
    });
  });
});
