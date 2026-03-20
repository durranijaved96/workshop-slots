import { useEffect, useRef } from 'react';
import { deriveSlotViewState } from '../models/deriveSlotViewState';
import { mockServerCall } from '../store/mockServerCall';
import { DeadlineBar } from './DeadlineBar';
import type { Slot, Reservation, SlotUIState, ViewerRole, SlotAction } from '../models/types';
import type { SlotsAction } from '../store/slotsReducer';

interface Props {
  slot: Slot;
  reservation: Reservation | null;
  ui: SlotUIState;
  role: ViewerRole;
  dispatch: React.Dispatch<SlotsAction>;
  now: number;
  isInFlight: boolean;
  error: string | null;  // per-slot error — not a global string
}

/**
 * SlotCard
 *
 * Zero status logic — all UI decisions delegated to deriveSlotViewState.
 * Receives domain state (slot, reservation) and UI state (ui) separately.
 * Error is per-slot so simultaneous failures on different slots both surface.
 */
export function SlotCard({ slot, reservation, ui, role, dispatch, now, isInFlight, error }: Props) {
  const view = deriveSlotViewState(slot, reservation, ui, role, now);
  const clearErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (clearErrorTimer.current !== null) clearTimeout(clearErrorTimer.current);
    };
  }, []);

  const fmt = (ms: number) =>
    new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  async function handleAction(actionId: SlotAction['id']) {
    if (isInFlight) return;

    const prevSlot = { ...slot };
    const prevReservation = reservation ? { ...reservation } : null;

    if (actionId === 'reserve') {
      const ts = Date.now(); // single timestamp for consistency
      dispatch({
        type: 'RESERVE',
        slotId: slot.id,
        reservation: {
          id: `res-${slot.id}-${ts}`,
          slotId: slot.id,
          requesterName: 'Demo Requester',
          createdAt: ts,
          confirmationDeadline: ts + 120_000,
        },
      });
      return;
    }

    if (actionId === 'reopen') {
      dispatch({ type: 'REOPEN_SLOT', slotId: slot.id });
      return;
    }

    if (actionId === 'confirm') {
      dispatch({ type: 'CONFIRM_OPTIMISTIC', slotId: slot.id, prevSlot, prevReservation });
      try {
        await mockServerCall();
        dispatch({ type: 'SETTLE_OPTIMISTIC', slotId: slot.id });
      } catch {
        dispatch({ type: 'ROLLBACK', slotId: slot.id, prevSlot, prevReservation });
        dispatch({ type: 'SET_ERROR', slotId: slot.id, message: 'Failed to confirm — rolled back. Please try again.' });
        if (clearErrorTimer.current !== null) clearTimeout(clearErrorTimer.current);
        clearErrorTimer.current = setTimeout(
          () => dispatch({ type: 'CLEAR_ERROR', slotId: slot.id }),
          4_000
        );
      }
      return;
    }

    if (actionId === 'cancel') {
      dispatch({ type: 'CANCEL_OPTIMISTIC', slotId: slot.id, prevSlot, prevReservation });
      try {
        await mockServerCall();
        dispatch({ type: 'SETTLE_OPTIMISTIC', slotId: slot.id });
      } catch {
        dispatch({ type: 'ROLLBACK', slotId: slot.id, prevSlot, prevReservation });
        dispatch({ type: 'SET_ERROR', slotId: slot.id, message: 'Failed to cancel — rolled back. Please try again.' });
        if (clearErrorTimer.current !== null) clearTimeout(clearErrorTimer.current);
        clearErrorTimer.current = setTimeout(
          () => dispatch({ type: 'CLEAR_ERROR', slotId: slot.id }),
          4_000
        );
      }
    }
  }

  return (
    <div className={[
      'slot-card',
      ui.optimistic ? 'slot-card--optimistic' : '',
      view.kind === 'EXPIRED' ? 'slot-card--expired' : '',
      error ? 'slot-card--error' : '',
    ].filter(Boolean).join(' ')}>

      <div className="slot-card__header">
        <div>
          <div className="slot-card__time">{fmt(slot.startTime)}</div>
          <div className="slot-card__duration">{slot.durationMinutes} min</div>
        </div>
        <span className={`badge badge--${view.badge}`}>{view.badge}</span>
      </div>

      {slot.note && <div className="slot-card__note">{slot.note}</div>}

      <div className="slot-card__headline">
        {view.headline}
        {view.subline && <span className="slot-card__subline">{view.subline}</span>}
      </div>

      {view.kind === 'PENDING' && reservation && (
        <DeadlineBar reservation={reservation} />
      )}

      {/* Per-slot inline error — shown on the card that failed, not as a global toast */}
      {error && <div className="slot-card__error" role="alert">{error}</div>}

      {view.actions.length > 0 && (
        <div className="slot-card__actions">
          {view.actions.map(action => (
            <button
              key={action.id}
              className={`btn btn--${action.variant}`}
              disabled={isInFlight && action.id !== 'reopen'}
              onClick={() => handleAction(action.id)}
            >
              {isInFlight && (action.id === 'confirm' || action.id === 'cancel')
                ? 'Saving…'
                : action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
