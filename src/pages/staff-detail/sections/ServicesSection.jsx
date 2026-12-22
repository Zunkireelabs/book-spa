import React, { useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Input } from 'components/base/input/input';
import { RiSearchLine } from '@remixicon/react';
import Icon from '../../../components/AppIcon';
import { Card, Loading, Problem, Note } from './ui';
import { Panel, Inner } from '../components/ProfileDashboard';
import { Chip } from 'components/base/badges/chip';
import { categoryState, toggleCategory, serviceCounts, filterCategories } from '../profileModel';

const CheckBox = ({ state, onChange, disabled, label }) => (
  <Checkbox className="shrink-0" aria-label={label} isDisabled={disabled} isSelected={state === 'all'} isIndeterminate={state === 'some'} onChange={() => onChange()} />
);

const ServicesEdit = ({ matrix, loading, error, onRetry, tickedSet, setTicked, readOnly, form, isCreate, staffLabel }) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const firstName = (form.name || '').trim().split(/\s+/)[0] || `this ${staffLabel.toLowerCase()}`;

  if (isCreate) return (
    <div className="mt-4"><Note icon="Info">Save this {staffLabel.toLowerCase()} first. You can pick their services right after.</Note></div>
  );
  if (!form.isServiceStaff) return (
    <div className="mt-4"><Note icon="Info">Support staff aren't booked for services, so there is nothing to pick here.</Note></div>
  );
  if (loading && !matrix) return <Loading />;
  if (error) return <Problem message={error} onRetry={onRetry} />;
  if (!matrix) return null;

  const cats = matrix.categories || [];
  const counts = serviceCounts(cats, tickedSet);
  const shown = filterCategories(cats, { search, filter, tickedSet });
  const toggleOne = (id) => setTicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });


  return (
    <div className="mt-3">
      <p className="text-sm text-text-secondary mb-3">What {firstName} can be booked for. Unticked services won't offer {firstName} on the calendar or online.</p>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Input aria-label="Search services" placeholder="Search services" value={search} onChange={setSearch} leadingIcon={RiSearchLine} className="min-w-[200px] max-w-sm flex-1" />
        <SegmentedControl aria-label="Service filter" selectedKeys={[filter]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setFilter(v); }}>
          <SegmentedControlItem id="all">All {counts.total}</SegmentedControlItem>
          <SegmentedControlItem id="ticked">Ticked {counts.ticked}</SegmentedControlItem>
          <SegmentedControlItem id="unticked">Not ticked {counts.notTicked}</SegmentedControlItem>
        </SegmentedControl>
        <span className="ml-auto text-xs text-text-tertiary">Bookings in the last 90 days</span>
      </div>

      {shown.length === 0 ? (
        <Card className="py-10 text-center text-sm text-text-secondary">{cats.length === 0 ? 'No services set up for this branch yet.' : 'No services match.'}</Card>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
          {shown.map((cat) => {
            const full = cats.find((c) => c.id === cat.id) || cat;
            const state = categoryState(full.services, tickedSet);
            const nTicked = full.services.filter((s) => s.openToAll || tickedSet.has(s.id)).length;
            const allLocked = full.services.every((s) => s.openToAll);
            return (
              <Panel key={cat.id} label={cat.name} headline={`${nTicked} of ${full.services.length}`}
                action={<CheckBox state={state} disabled={readOnly || allLocked} label={`Select all in ${cat.name}`} onChange={() => setTicked((prev) => toggleCategory(full.services, prev))} />}>
                {cat.services.map((s) => {
                  const ticked = s.openToAll || tickedSet.has(s.id);
                  return (
                    <Inner key={s.id}>
                      <CheckBox state={ticked ? 'all' : 'none'} disabled={readOnly || s.openToAll} label={s.name} onChange={() => toggleOne(s.id)} />
                      <span className="min-w-0 flex-1 break-words text-body-medium text-text-primary">{s.name}{s.openToAll && <span className="ml-2 text-body-2-regular text-text-tertiary">open to everyone</span>}</span>
                      <span className="hidden text-body-regular text-text-secondary sm:block">{s.durationMinutes ? `${s.durationMinutes} min` : ''}</span>
                      <Chip variant="subtle" color="gray">NPR {Math.round(Number(s.price) || 0).toLocaleString('en-IN')}</Chip>
                      <span className="w-8 text-right text-body-regular tabular-nums text-text-secondary">{s.bookings90d ? s.bookings90d : '—'}</span>
                    </Inner>
                  );
                })}
              </Panel>
            );
          })}
        </div>
      )}
      <p className="mt-3 text-xs text-text-tertiary">Services open to everyone can only be changed from the Services page.</p>
    </div>
  );
};



// Read-only: the same cards, ticked services only, then what is not offered.
const ServicesView = ({ matrix, loading, error, onRetry, tickedSet }) => {
  if (loading && !matrix) return <Loading />;
  if (error) return <Problem message={error} onRetry={onRetry} />;
  if (!matrix) return null;
  const cats = matrix.categories || [];
  const offered = (s) => s.openToAll || tickedSet.has(s.id);
  const notOffered = cats.flatMap((c) => c.services.filter((s) => !offered(s)).map((s) => s.name));
  if (!cats.length) return <p className="mt-4 text-sm text-text-secondary">No services set up for this branch yet.</p>;
  return (
    <div className="mt-3 flex flex-col gap-4">
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        {cats.map((c) => {
          const on = c.services.filter(offered);
          if (!on.length) return null;
          return (
            <Panel key={c.id} label={c.name} headline={`${on.length} of ${c.services.length}`}>
              {on.map((s) => (
                <Inner key={s.id}>
                  <span className="min-w-0 flex-1 break-words text-body-medium text-text-primary">{s.name}</span>
                  <span className="hidden text-body-regular text-text-secondary sm:block">{s.durationMinutes ? `${s.durationMinutes} min` : ''}</span>
                  <Chip variant="subtle" color="gray">NPR {Math.round(Number(s.price) || 0).toLocaleString('en-IN')}</Chip>
                </Inner>
              ))}
            </Panel>
          );
        })}
      </div>
      {notOffered.length > 0 && <p className="flex gap-2 text-body-regular text-text-secondary"><Icon name="X" size={14} className="mt-0.5 shrink-0" /><span>Not offered: {notOffered.join(', ')}</span></p>}
    </div>
  );
};

const ServicesSection = ({ editing, ...props }) => (editing ? <ServicesEdit {...props} /> : <ServicesView {...props} />);

export default ServicesSection;
