import React, { useState } from 'react';
import ConfirmDialog from 'components/ui/ConfirmDialog';
import { PanelShell, FormBody, InfoRows, OverflowMenu, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import { cancelClass, stopClassWeekly } from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { useUse24h } from '../../../../hooks/useUse24h';
import { formatClockRange } from '../../../../utils/clockTime';
import { npr } from '../Area/listKit';
import { WEEKDAYS, classState, hasStarted } from './classes';

// One class date: its details, "Edit class", and (managers and admins) cancel or stop.
const ClassPanel = ({ cls, canManage = false, onEdit, onClose, onDone, guardRef }) => {
  const { staffLabel, locationLabel } = useIndustry();
  const [use24h] = useUse24h();
  const [ask, setAsk] = useState(null); // 'cancel' | 'weekday' | 'all'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const state = classState(cls);
  const open = cls.status === 'open';
  const editable = canManage && open && !hasStarted(cls.date, cls.start_time);
  const day = cls.schedule_id ? WEEKDAYS[cls.weekday] : '';

  const ASK = {
    cancel: { title: 'Cancel this date', message: `${cls.name} on ${formatShortDate(cls.date)} will not run.`, confirm: 'Cancel this date', done: 'Class cancelled' },
    weekday: { title: `Stop every ${day}`, message: `${cls.name} stops on ${day}s from ${formatShortDate(cls.date)}.`, confirm: 'Stop', done: `Stopped every ${day}` },
    all: { title: 'End on all days', message: `${cls.name} stops on every class day from ${formatShortDate(cls.date)}.`, confirm: 'End class', done: 'Class ended' },
  };
  const run = async () => {
    setBusy(true); setError('');
    const r = ask === 'cancel' ? await cancelClass({ sessionId: cls.id }) : await stopClassWeekly({ sessionId: cls.id, allDays: ask === 'all' });
    setBusy(false);
    if (r.error) { setError(r.error.message); setAsk(null); return; }
    setAsk(null);
    onDone(ASK[ask].done);
  };

  const items = !canManage || !open ? [] : [
    { key: 'cancel', label: 'Cancel this date', icon: 'XCircle', run: () => setAsk('cancel'), danger: true },
    ...(cls.schedule_id ? [
      { key: 'weekday', label: `Stop every ${day}`, icon: 'Ban', run: () => setAsk('weekday'), danger: true },
      { key: 'all', label: 'End on all days', icon: 'Ban', run: () => setAsk('all'), danger: true },
    ] : []),
  ];

  return (
    <PanelShell title={cls.name} onClose={onClose} guardRef={guardRef} busy={busy} cancelLabel="Close"
      headerExtra={items.length ? <OverflowMenu items={items} label="Class actions" /> : null}
      hideFooter={!editable} primary={editable ? { label: 'Edit class', onClick: () => onEdit(cls) } : undefined}>
      <FormBody>
        <InfoRows rows={[
          ['When', `${formatShortDate(cls.date)} · ${formatClockRange(cls.start_time, cls.end_time, use24h)}`],
          cls.schedule_id && ['Repeats', `Every ${day}`],
          [staffLabel, cls.therapist_name || 'None'],
          [locationLabel, cls.room_name || 'None'],
          ['Booked', `${cls.booked} of ${cls.spots}`],
          ['Length', `${cls.minutes} min`],
          cls.price != null && ['Price', npr(cls.price)],
          state.label && ['State', state.label],
          cls.cancel_reason && ['Reason', cls.cancel_reason],
        ]} />
        <InlineError message={error} />
      </FormBody>
      {ask && <ConfirmDialog title={ASK[ask].title} message={ASK[ask].message} confirmLabel={ASK[ask].confirm} requireReason={false} isSubmitting={busy} onConfirm={run} onClose={() => setAsk(null)} />}
    </PanelShell>
  );
};

export default ClassPanel;
