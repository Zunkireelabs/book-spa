import React from 'react';
import Button from '../../components/ui/Button';
import Icon from '../../components/AppIcon';

/** New-tenant card: real setup steps with ticks from the actual counts. Hides itself once everything is done. */
const SetupChecklist = ({ steps, onGo }) => {
  if (!steps || steps.every((s) => s.done)) return null;
  const left = steps.filter((s) => !s.done).length;
  return (
    <section className="bg-white rounded-lg border border-primary/30" data-setup-checklist>
      <header className="flex items-center gap-2 px-4 py-3 border-b border-gray-100">
        <Icon name="Rocket" size={16} className="text-primary" />
        <h2 className="text-sm font-semibold text-gray-900">Get set up</h2>
        <span className="ml-auto text-xs text-gray-500">{left} left · numbers fill in as you take bookings</span>
      </header>
      <ul className="p-2">
        {steps.map((s) => (
          <li key={s.key}>
            <Button variant="ghost" size="sm" fullWidth disabled={s.done} onClick={() => onGo(s.view)} className="justify-start"
              iconName={s.done ? 'CheckCircle2' : 'Circle'} trailingIcon={s.done ? undefined : <Icon name="ChevronRight" size={14} />}>
              <span className={s.done ? 'line-through' : ''}>{s.label}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default SetupChecklist;
