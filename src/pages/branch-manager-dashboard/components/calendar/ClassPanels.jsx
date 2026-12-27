import React from 'react';
import ClassPanel from './ClassPanel';
import AddClassPanel from './AddClassPanel';
import EditClassPanel from './EditClassPanel';

// The calendar's class side panel: { type: 'view', cls } | { type: 'add', initial } | { type: 'edit', cls, change }.
const ClassPanels = ({ panel, setPanel, branchId, canManage, guardRef, onSaved }) => {
  if (!panel) return null;
  const close = () => setPanel(null);
  const saved = (message) => { setPanel(null); onSaved(message); };
  if (panel.type === 'add') return <AddClassPanel branchId={branchId} initial={panel.initial} onClose={close} onSaved={saved} guardRef={guardRef} />;
  if (panel.type === 'edit') {
    return <EditClassPanel key={`${panel.cls.id}-${panel.change ? JSON.stringify(panel.change) : 'edit'}`} cls={panel.cls} change={panel.change}
      branchId={panel.cls.branch_id || branchId} onClose={close} onSaved={saved} guardRef={guardRef} />;
  }
  return <ClassPanel key={panel.cls.id} cls={panel.cls} canManage={canManage} onEdit={(cls) => setPanel({ type: 'edit', cls })} onClose={close} onDone={saved} guardRef={guardRef} />;
};

export default ClassPanels;
