# Workshop Slots

A coordination tool for a two-sided workshop booking platform.

---

## Getting started

```bash
npm install
npm run dev    # localhost:5173
npm test       # run all unit tests
```

---

## Three pre-start decisions

### 1. View-state vocabulary size

Chose **5 named `ViewStateKind` values** (OPEN, PENDING, CONFIRMED, CANCELLED, EXPIRED) rather than branching on every `role × SlotStatus` permutation.

The role distinction lives *inside* each kind's payload — different headline, actions, and `requesterName` visibility — not in separate kinds. This keeps `deriveSlotViewState` readable, the test surface small, and means adding a new role is a single-function change.

### 2. Optimistic rollback strategy — snapshot-in-action

Chose to **carry `prevSlot` + `prevReservation` inside each optimistic action** rather than maintaining a separate undo stack or computing diffs.

`ROLLBACK` is a single reducer case that restores both atomically from the snapshot. No diff logic. No mutation. No intermediate state reachable. The rollback path is structurally identical in complexity to the happy path — easy to audit, easy to test in isolation.

### 3. Deadline expiry — event-driven, not polled

Chose a **single `setTimeout` per reserved slot** in `useDeadlineExpiry`, cleaned up on unmount.

The alternative — polling with `setInterval` or calling `Date.now()` in a render loop — would recompute derived state on every tick and make the expiry logic entangled with display concerns. The visual countdown bar (`DeadlineBar`) runs its own separate `setInterval` for display only — these two concerns are intentionally decoupled.

---

## State management: `useReducer`

Chosen over Zustand/Redux because:
- All state is one flat object — no middleware or selectors needed
- Rollback maps to one reducer case carrying a snapshot
- The reducer is a pure function, testable without a Provider or mock store
- No extra dependencies

Would use Redux Toolkit in a larger app needing devtools, time-travel, or persistence middleware.

---

## UI decisions (beyond the brief)

Two additions made after modelling the core logic:

**Split-screen + single-view toggle** — split view proves the brief's shared-state requirement visually: reserve on the right and watch it update on the left in the same render cycle. Single view with a role toggle is the realistic production pattern — operators and requesters are different people on different devices. Both modes share the same store and dispatch; the toggle is a pure rendering decision.

**Reopen cancelled slots** — the brief says "a slot cannot go backwards", which applies to the reservation lifecycle, not the physical time slot. A cancelled reservation stays cancelled (history preserved). An operator can reopen the slot for a brand-new booking. See the Reopen behaviour section below.

## Reopen behaviour

The brief says *"a slot cannot go backwards"* — this refers to the **reservation lifecycle**, not the physical availability of a time slot.

A cancelled reservation stays cancelled (history preserved). But an operator can **reopen** the slot, resetting it to `available` for a brand-new booking by any requester. This is not reversing the state machine; it is clearing the slot for a fresh reservation cycle.

State machine:
```
available → reserved → confirmed      (terminal)
                     → cancelled  →(operator reopen)→ available
```

`REOPEN_SLOT` does NOT restore the old reservation. It creates a clean slate.

---

## Architecture

```
src/
  models/
    types.ts                    — Slot, Reservation, ViewStateKind, SlotViewState
    deriveSlotViewState.ts      — single source of truth for all UI decisions
  store/
    slotsReducer.ts             — all state transitions; ROLLBACK section is first
    mockServerCall.ts           — 20% failure rate async mock
  hooks/
    useDeadlineExpiry.ts        — event-driven expiry, one setTimeout per slot
  components/
    SlotCard.tsx                — renders one slot; zero status logic inside
    SlotList.tsx                — maps slots to SlotCards, passes now + isInFlight
    DeadlineBar.tsx             — visual countdown; local display state only
  test/
    deriveSlotViewState.test.ts — unit tests written before any UI
    slotsReducer.test.ts        — reducer tests; ROLLBACK + REOPEN sections first
    useDeadlineExpiry.test.ts   — timer tests using fake timers
```

**Constraints enforced:**
- No component branches on `slot.status` — all logic flows through `deriveSlotViewState`
- `inFlight` lives in global state so both split-screen panels share the same lock

---

## Rollback path (read this first)

1. Snapshot `prevSlot` and `prevReservation` before any mutation
2. Dispatch `CONFIRM_OPTIMISTIC` / `CANCEL_OPTIMISTIC` — UI updates immediately; `slotUI.optimistic` dims the card; `inFlight` set locks both panels
3. Await `mockServerCall()` — 400–800ms, 20% failure rate
4. **Success** → `SETTLE_OPTIMISTIC` clears `slotUI.optimistic` and removes `inFlight` lock
5. **Failure** → `ROLLBACK` atomically restores slot + reservation from snapshot, clears `slotUI.optimistic` + lock, shows per-slot inline error for 4s

Rollback cannot partially succeed. Both objects restored in one reducer case from one snapshot.

---

## Deadline expiry

`useDeadlineExpiry` registers one `setTimeout` per reserved slot. On fire:
1. Dispatches `EXPIRE_SLOT` → slot domain status reverts to `available`, `slotUI.justExpired` set to `true`
2. After 3s, dispatches `CLEAR_EXPIRED` → `slotUI.justExpired` cleared, card shows as clean OPEN

Two separate timer tracking structures with different lifetimes:
- **Expiry timers** — cleared on effect cleanup when `reservedKey` changes (i.e., when a slot leaves the reserved state)
- **Clear timers** — stored in a stable `useRef<Map>`, cleared only on unmount

This separation is critical: after `EXPIRE_SLOT` fires, the slot becomes `available`, which changes `reservedKey`, which runs the effect cleanup. If `CLEAR_EXPIRED` timers were in the same array, they would be cancelled before firing — leaving the card permanently stuck showing "expired". The stable ref ensures `CLEAR_EXPIRED` always fires.

`DeadlineBar` runs its own separate `setInterval` for visual countdown only — never touches the store. Application state and display state are decoupled.

---

## What I'd add with more time

- Real identity for requesters (`RequesterContext`) instead of the demo string
- WebSocket subscription to replace `useReducer` — the client state shape is already designed for server pushes since domain and UI state are separated. The rest of the code would not change
- Debounce on reserve to prevent double-tap on mobile
- BroadcastChannel so split panels genuinely run in separate browser contexts
- E2E tests (Playwright): reserve → confirm, rollback path, deadline expiry while mounted
- Slot creation UI for operators (date/time picker, duration, note)
