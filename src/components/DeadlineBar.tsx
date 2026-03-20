import { useState, useEffect } from 'react';
import type { Reservation } from '../models/types';

interface Props {
  reservation: Reservation;
}

/**
 * DeadlineBar
 *
 * Visual-only countdown. Maintains its own local interval for display —
 * intentionally separate from useDeadlineExpiry which drives app state.
 * This component never touches the global store.
 */
export function DeadlineBar({ reservation }: Props) {
  const total = reservation.confirmationDeadline - reservation.createdAt;

  const getPct = () => {
    if (total <= 0) return 0; // guard division by zero
    const remaining = reservation.confirmationDeadline - Date.now();
    return Math.max(0, Math.min(100, (remaining / total) * 100));
  };

  const getSecs = () =>
    Math.max(0, Math.round((reservation.confirmationDeadline - Date.now()) / 1000));

  const [pct, setPct] = useState(getPct);
  const [secs, setSecs] = useState(getSecs);

  useEffect(() => {
    const id = setInterval(() => {
      const p = getPct();
      setPct(p);
      setSecs(getSecs());
      if (p <= 0) clearInterval(id);
    }, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservation.confirmationDeadline, reservation.createdAt]);

  const urgent = pct < 25;

  return (
    <div className="deadline-wrap">
      <div className="deadline-bar">
        <div
          className={`deadline-fill${urgent ? ' deadline-fill--urgent' : ''}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="deadline-text">
        {secs > 0 ? `${secs}s to confirm` : 'Deadline passed'}
      </span>
    </div>
  );
}
