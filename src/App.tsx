import { useReducer, useState } from 'react';
import { slotsReducer, makeInitialState } from './store/slotsReducer';
import { useDeadlineExpiry } from './hooks/useDeadlineExpiry';
import { SlotList } from './components/SlotList';
import type { ViewerRole } from './models/types';
import './App.css';

type ViewMode = 'split' | 'single';

/**
 * App
 *
 * Two view modes:
 *
 * SPLIT (default) — both roles shown side-by-side from the same store.
 * Demonstrates the shared-state requirement directly: reserve a slot on the
 * right and watch it update on the left in the same render cycle.
 *
 * SINGLE — one role at a time with a toggle. The real-world UI pattern:
 * operators and requesters are different people on different devices.
 *
 * Both modes share the same store and dispatch — the mode switch is purely
 * a rendering decision, not a state decision.
 */
export function App() {
  const [state, dispatch] = useReducer(slotsReducer, null, makeInitialState);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [singleRole, setSingleRole] = useState<ViewerRole>('operator');

  useDeadlineExpiry(state.slots, state.reservations, dispatch);

  return (
    <div className="app">
      <header className="app__header">
        <div className="app__logo">Workshop <span>/ slots</span></div>
        <div className="app__header-controls">
          {/* View mode toggle */}
          <div className="toggle-group" role="group" aria-label="View mode">
            <button
              className={`toggle-btn${viewMode === 'split' ? ' toggle-btn--active' : ''}`}
              onClick={() => setViewMode('split')}
            >
              Split view
            </button>
            <button
              className={`toggle-btn${viewMode === 'single' ? ' toggle-btn--active' : ''}`}
              onClick={() => setViewMode('single')}
            >
              Single view
            </button>
          </div>

          {/* Role toggle — only visible in single mode */}
          {viewMode === 'single' && (
            <div className="toggle-group" role="group" aria-label="Active role">
              <button
                className={`toggle-btn${singleRole === 'operator' ? ' toggle-btn--active toggle-btn--operator' : ''}`}
                onClick={() => setSingleRole('operator')}
              >
                Operator
              </button>
              <button
                className={`toggle-btn${singleRole === 'requester' ? ' toggle-btn--active toggle-btn--requester' : ''}`}
                onClick={() => setSingleRole('requester')}
              >
                Requester
              </button>
            </div>
          )}
        </div>
      </header>

      {viewMode === 'split' ? (
        <div className="split-screen">
          <div className="panel">
            <div className="panel__header panel__header--operator">
              <span className="panel__role-badge">Operator</span>
              <span className="panel__role-desc">Confirm, cancel, or reopen slots</span>
            </div>
            <SlotList state={state} role="operator" dispatch={dispatch} />
          </div>

          <div className="split-divider" aria-hidden="true" />

          <div className="panel">
            <div className="panel__header panel__header--requester">
              <span className="panel__role-badge">Requester</span>
              <span className="panel__role-desc">Reserve available slots</span>
            </div>
            <SlotList state={state} role="requester" dispatch={dispatch} />
          </div>
        </div>
      ) : (
        <div className="single-screen">
          <div className={`panel__header panel__header--${singleRole}`}>
            <span className="panel__role-badge">
              {singleRole === 'operator' ? 'Operator' : 'Requester'}
            </span>
            <span className="panel__role-desc">
              {singleRole === 'operator'
                ? 'Confirm, cancel, or reopen slots'
                : 'Reserve available slots'}
            </span>
          </div>
          <SlotList state={state} role={singleRole} dispatch={dispatch} />
        </div>
      )}

      {/* Errors are shown inline on each SlotCard — no global toast needed */}
    </div>
  );
}
