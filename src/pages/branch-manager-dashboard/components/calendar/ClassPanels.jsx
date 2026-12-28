import React from 'react';
import ClassPanel from './ClassPanel';
import AddClassPanel from './AddClassPanel';
import BookClassPanel from './BookClassPanel';
import EditClassPanel from './EditClassPanel';
import SellPackPanel from '../Packages/SellPackPanel';
import { CallListPanel } from './classPeople';

// The calendar's class side panel: { type: 'view', cls, payFor } | { type: 'add', initial } | { type: 'edit', cls, change } | { type: 'book', date } | { type: 'sell' } | { type: 'people', message, people }.
// onSaved: something was written and the panel is done; onChanged: the calendar must be read again, the panel stays.
const ClassPanels = ({ panel, setPanel, branchId, canManage, guardRef, onSaved, onChanged, notify, onPrivateSession }) => {
  if (!panel) return null;
  const close = () => setPanel(null);
  // People whose class was moved, cancelled or stopped are shown next, so staff can call them.
  const saved = (message, people = []) => { setPanel(people?.length ? { type: 'people', message, people } : null); onSaved(message); };
  if (panel.type === 'people') return <CallListPanel message={panel.message} people={panel.people} onClose={close} />;
  if (panel.type === 'add') return <AddClassPanel branchId={branchId} initial={panel.initial} onClose={close} onSaved={saved} guardRef={guardRef} />;
  if (panel.type === 'sell') return <SellPackPanel onClose={close} onIssued={(_, message) => saved(message)} guardRef={guardRef} />;
  if (panel.type === 'book') {
    return <BookClassPanel branchId={branchId} date={panel.date} onClose={close} guardRef={guardRef} onChanged={onChanged} onPrivateSession={onPrivateSession}
      onSaved={(message, payIn) => { saved(message); if (payIn) setPanel({ type: 'view', cls: { id: payIn.sessionId }, payFor: payIn.bookingId }); }} />;
  }
  if (panel.type === 'edit') {
    return <EditClassPanel key={`${panel.cls.id}-${panel.change ? JSON.stringify(panel.change) : 'edit'}`} cls={panel.cls} change={panel.change}
      branchId={panel.cls.branch_id || branchId} onClose={close} onSaved={saved} guardRef={guardRef} />;
  }
  return <ClassPanel key={panel.cls.id} cls={panel.cls} payFor={panel.payFor} canManage={canManage} onEdit={(cls) => setPanel({ type: 'edit', cls })} onClose={close} onDone={saved}
    onChanged={onChanged} notify={notify} guardRef={guardRef} />;
};

export default ClassPanels;
