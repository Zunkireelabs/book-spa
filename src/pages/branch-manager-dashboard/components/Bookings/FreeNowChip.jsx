import React, { useState, useRef, useEffect } from 'react';
import { initials } from '../../../../utils/customerDirectory';
import { MENU_CARD } from '../../../../components/ui/ListToolbarKit';
import Button from '../../../../components/ui/Button';


// "● Free now 4 [avatars] ▾" with a card that opens on hover, click and keyboard. `onBook(therapistId)` is omitted for read-only roles.
const FreeNowChip = ({ availability, nowLabel, serviceNamesFor, onBook }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const timer = useRef(null);
  const { free, inSession, basis } = availability;
  const onToday = basis === 'bookings'; // no shift hours or check-ins recorded: only people with a booking today are counted

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hoverOpen = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(true), 120); };
  const hoverClose = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(false), 220); };

  return (
    <div ref={ref} className="relative shrink-0 ml-2" onMouseEnter={hoverOpen} onMouseLeave={hoverClose}>
      <Button variant="secondary" onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} data-free-chip
        className={open ? 'bg-background-primary-hover!' : ''}>
        <span className="inline-flex items-center gap-2">
          <i className="w-[7px] h-[7px] rounded-full bg-success" />Free now{onToday && <span className="hidden sm:inline">&nbsp;(on today)</span>} <b className="font-semibold tabular-nums">{free.length}</b>
          <span className="hidden 2xl:flex">
            {free.slice(0, 4).map((f) => <i key={f.therapist.id} className="w-[22px] h-[22px] rounded-full bg-accent-50 text-accent-700 border-2 border-background-primary-default text-[9px] not-italic font-semibold grid place-items-center -ml-1.5 first:ml-0">{initials(f.therapist.name)}</i>)}
          </span>
        </span>
      </Button>
      {open && (
        <div role="dialog" aria-label="Free now" className={`absolute right-0 top-full mt-1.5 z-dropdown w-[320px] max-w-[calc(100vw-24px)] max-h-[70vh] overflow-y-auto ${MENU_CARD}`}>
          <div className="text-caption-1-semibold text-text-tertiary uppercase tracking-wide px-2 pt-1.5 pb-1">Free now <span className="normal-case tracking-normal font-medium">· {nowLabel}</span></div>
          {onToday && <p className="px-2 pb-1.5 text-caption-1-regular text-text-tertiary">No shift hours or check-ins are recorded, so this counts people with a booking today.</p>}
          {free.length === 0 && <p className="px-2 py-2 text-body-regular text-text-tertiary">Nobody is free right now.</p>}
          {free.map((f) => {
            const svc = serviceNamesFor(f.therapist.id);
            return (
              <div key={f.therapist.id} className="flex items-center gap-2.5 px-2 py-1.5 rounded-[10px] hover:bg-dropdown-item-hover-background" data-free-row={f.therapist.id}>
                <i className="w-[26px] h-[26px] rounded-full bg-accent-50 text-accent-700 text-[10px] not-italic font-semibold grid place-items-center shrink-0">{initials(f.therapist.name)}</i>
                <div className="min-w-0 flex-1">
                  <b className="block text-body-medium text-text-primary truncate">{f.therapist.name}</b>
                  {/* Wraps, never cut: "Shift started 9:00am · free until 2:45pm" must read in full on a phone. */}
                  {f.status && <span className="block text-caption-1-regular text-text-tertiary" data-free-status>{f.status}</span>}
                  <span className="block text-caption-1-regular text-text-tertiary">{[f.label, svc].filter(Boolean).join(' · ')}</span>
                </div>
                {onBook && <Button variant="secondary" size="xs" onClick={() => { setOpen(false); onBook(f.therapist.id); }} className="shrink-0">Book</Button>}
              </div>
            );
          })}
          {inSession.length > 0 && (
            <>
              <div className="text-caption-1-semibold text-text-tertiary uppercase tracking-wide px-2 pt-3 pb-1">In session <span className="normal-case tracking-normal font-medium">· {inSession.length}</span></div>
              {inSession.map((s) => (
                <div key={s.therapist.id} className="flex items-center gap-2.5 px-2 py-1.5" data-session-row={s.therapist.id}>
                  <i className="w-[26px] h-[26px] rounded-full bg-background-tertiary-default text-text-secondary text-[10px] not-italic font-semibold grid place-items-center shrink-0">{initials(s.therapist.name)}</i>
                  <div className="min-w-0"><b className="block text-body-medium text-text-primary truncate">{s.therapist.name}</b><span className="block text-caption-1-regular text-text-tertiary">{s.label}</span></div>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default FreeNowChip;
