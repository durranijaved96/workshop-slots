import { SlotCard } from './SlotCard';
import { defaultSlotUIState } from '../models/types';
import type { ViewerRole } from '../models/types';
import type { SlotsState, SlotsAction } from '../store/slotsReducer';

interface Props {
  state: SlotsState;
  role: ViewerRole;
  dispatch: React.Dispatch<SlotsAction>;
}

export function SlotList({ state, role, dispatch }: Props) {
  const now = Date.now();

  return (
    <div className="slot-list">
      {state.slots.map(slot => (
        <SlotCard
          key={slot.id}
          slot={slot}
          reservation={state.reservations[slot.id] ?? null}
          ui={state.slotUI[slot.id] ?? defaultSlotUIState}
          role={role}
          dispatch={dispatch}
          now={now}
          isInFlight={state.inFlight.has(slot.id)}
          error={state.errors[slot.id] ?? null}
        />
      ))}
    </div>
  );
}
