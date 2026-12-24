import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import PlatformShell from './components/PlatformShell';
import NoticeContent from 'components/ui/NoticeContent';
import { Modal, ModalHeader, ModalFooter } from 'components/base/modal/modal';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Checkbox } from 'components/ui/Checkbox';
import { Input } from 'components/base/input/input';
import { NOTICE_MAX, TONES, validateNotice, nepalToIso, isoToNepal, fmtNepal, inOrAgo, statusOf } from 'lib/notices';
import { listAllNotices, listOrgs, createNotice, updateNotice, endNoticeNow, removeNotice } from 'services/noticesApi';
import { Button } from 'components/base/buttons/button';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, exportSelectedRows } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// Platform admin: post, edit, end and remove the notices staff see in the top strip (ZNLY-466).
const TONE_LABEL = { celebration: 'Celebration', info: 'Info', warning: 'Warning' };
const STATUS = {
  live: ['Live', 'bg-green-100 text-green-800'],
  scheduled: ['Scheduled', 'bg-blue-100 text-blue-800'],
  ended: ['Ended', 'bg-gray-100 text-gray-600'],
};
const EMPTY = { id: null, title: 'New notice', message: '', tone: 'info', emoji: '', link_url: '', link_label: '', starts: '', ends: '', who: 'all', org_ids: [] };

const Choice = ({ label, value, options, onChange }) => (
  <SegmentedControl aria-label={label} selectedKeys={[value]} onSelectionChange={(k) => { const v = [...k][0]; if (v) onChange(v); }}>
    {options.map(([id, text]) => <SegmentedControlItem key={id} id={id}>{text}</SegmentedControlItem>)}
  </SegmentedControl>
);
const Field = ({ label, required, hint, error, children }) => (
  <div>
    <div className="font-body text-body-2-medium text-text-primary mb-1">{label}{required && <span className="text-error"> *</span>}</div>
    {children}
    {(error || hint) && <div className={`font-body text-caption-1-regular mt-1 ${error ? 'text-error' : 'text-text-secondary'}`}>{error || hint}</div>}
  </div>
);

const Bare = ({ actions, children }) => <><div className="flex justify-end">{actions}</div>{children}</>;

export default function PlatformNotices({ bare }) {
  const Shell = bare ? Bare : PlatformShell;
  const [rows, setRows] = useState([]);
  const [orgs, setOrgs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null); // { kind: 'end' | 'remove', row }
  const [now, setNow] = useState(() => Date.now());
  const sel = useRowSelection(useMemo(() => rows.map((n) => String(n.id)), [rows]));
  const tableRef = useRef(null);

  const load = useCallback(async () => {
    try { setRows((await listAllNotices()) || []); setError(''); } catch (e) { setError(e.message || 'Could not load the notices.'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); listOrgs().then((o) => setOrgs(o || [])).catch(() => {}); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30 * 1000); return () => clearInterval(t); }, []);

  const orgName = useMemo(() => Object.fromEntries(orgs.map((o) => [o.id, o.name])), [orgs]);
  const who = (n) => (n.org_ids ? n.org_ids.map((id) => orgName[id] || 'Unknown tenant').join(', ') : 'All tenants');

  const startNew = () => setForm({ ...EMPTY });
  const startEdit = (n) => setForm({ ...EMPTY, id: n.id, title: 'Edit notice', message: n.message, tone: n.tone, emoji: n.emoji || '', link_url: n.link_url || '', link_label: n.link_label || '', starts: isoToNepal(n.starts_at), ends: isoToNepal(n.ends_at), who: n.org_ids ? 'chosen' : 'all', org_ids: n.org_ids || [] });
  const copyAsNew = (n) => setForm({ ...EMPTY, title: `New notice (copy of "${n.message.slice(0, 24)}${n.message.length > 24 ? '…' : ''}")`, message: n.message, tone: n.tone, emoji: n.emoji || '', link_url: n.link_url || '', link_label: n.link_label || '', who: n.org_ids ? 'chosen' : 'all', org_ids: n.org_ids || [] });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const errors = form ? validateNotice(form) : {};
  const startsIso = form && nepalToIso(form.starts), endsIso = form && nepalToIso(form.ends);
  // Empty required fields stay quiet until they are filled wrong; the rest is checked live.
  const shown = {
    message: form && form.message.trim().length > NOTICE_MAX ? errors.message : '',
    link_url: form?.link_url ? errors.link_url : '',
    link_label: form?.link_url && form.link_label ? errors.link_label : '',
    ends: startsIso && endsIso ? errors.ends : '',
    org_ids: form?.who === 'chosen' ? errors.org_ids : '',
  };
  const invalid = Object.keys(errors).length > 0;
  const hintFor = () => (errors.ends && startsIso && endsIso ? ' (fix the end time)' : errors.starts || errors.ends ? ' (set the dates)' : errors.org_ids ? ' (pick a tenant)' : '');

  const save = async () => {
    if (invalid || saving) return;
    setSaving(true); setError('');
    const row = {
      message: form.message.trim(), tone: form.tone, emoji: form.emoji.trim() || null,
      link_url: form.link_url.trim() || null, link_label: form.link_url.trim() ? form.link_label.trim() : null,
      starts_at: startsIso, ends_at: endsIso, org_ids: form.who === 'all' ? null : form.org_ids,
    };
    try { await (form.id ? updateNotice(form.id, row) : createNotice(row)); setForm(null); await load(); }
    catch { setError('Could not save the notice. Check the fields and try again.'); }
    finally { setSaving(false); }
  };
  const runConfirm = async () => {
    const { kind, row } = confirm;
    try { await (kind === 'end' ? endNoticeNow(row.id) : removeNotice(row.id)); setConfirm(null); await load(); }
    catch { setConfirm(null); setError('Could not do that. Try again.'); }
  };

  const distance = (n) => { const st = statusOf(n, now); return st === 'scheduled' ? `starts ${inOrAgo(Date.parse(n.starts_at), now)}` : st === 'live' ? `ends ${inOrAgo(Date.parse(n.ends_at), now)}` : `ended ${inOrAgo(Date.parse(n.ends_at), now)}`; };
  const StatusChip = ({ n }) => { const st = statusOf(n, now); return <span className={`rounded-full px-2 py-0.5 text-caption-2-semibold ${STATUS[st][1]}`}>{STATUS[st][0]}</span>; };
  const RowButtons = ({ n }) => {
    const st = statusOf(n, now);
    return (
      <>
        {st === 'ended' ? <Button variant="secondary" size="small" onClick={() => copyAsNew(n)}>Use again</Button> : <Button variant="secondary" size="small" onClick={() => startEdit(n)}>Edit</Button>}
        {st === 'live' && <Button variant="secondary" size="small" onClick={() => setConfirm({ kind: 'end', row: n })}>End now</Button>}
        {st === 'scheduled' && <Button variant="secondary" size="small" onClick={() => setConfirm({ kind: 'remove', row: n })}>Remove</Button>}
      </>
    );
  };

  const preview = form && form.message.trim() ? { ...form, message: form.message.trim(), emoji: form.emoji.trim(), link_url: form.link_url.trim(), link_label: form.link_label.trim() } : null;

  return (
    <Shell title="Notices" actions={!form && <Button variant="primary" onClick={startNew}>+ New notice</Button>}>
        <p className="font-body text-sm text-text-secondary">Shown in the top strip of the staff app. One at a time; a version update shows first. Now: {fmtNepal(new Date(now).toISOString())} Nepal.</p>
        {error && <p role="alert" className="font-body text-sm text-error">{error}</p>}

        {form && (
          <Drawer isOpen aria-label={form.title} onOpenChange={(open) => !open && setForm(null)}>
            <DrawerHeader title={form.title} />
            <DrawerBody className="space-y-3">
            <Input label="Message" isRequired value={form.message} onChange={(message) => set({ message })} isInvalid={!!shown.message} hint={shown.message || `${form.message.trim().length} of ${NOTICE_MAX} characters. Plain text only. It never gets cut: long text wraps onto more lines.`} />
            <Field label="Tone" required>
              <Choice label="Tone" value={form.tone} options={TONES.map((t) => [t, TONE_LABEL[t]])} onChange={(tone) => set({ tone })} />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Emoji (optional)" value={form.emoji} maxLength={8} onChange={(emoji) => set({ emoji })} />
              <Input label="Link (optional)" placeholder="https://… or /path" value={form.link_url} onChange={(link_url) => set({ link_url })} isInvalid={!!shown.link_url} hint={shown.link_url || 'Only https:// or a path starting with /'} />
            </div>
            <Input label="Link label (optional)" value={form.link_label} onChange={(link_label) => set({ link_label })} isInvalid={!!shown.link_label} hint={shown.link_label || 'Needed only when there is a link. Shown as the button.'} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input type="datetime-local" label="Starts" isRequired value={form.starts} onChange={(starts) => set({ starts })} hint={startsIso ? `Nepal time (UTC+5:45) · ${inOrAgo(Date.parse(startsIso), now)}` : 'Nepal time (UTC+5:45)'} />
              <Input type="datetime-local" label="Ends" isRequired value={form.ends} onChange={(ends) => set({ ends })} isInvalid={!!shown.ends} hint={shown.ends || (endsIso ? `Nepal time (UTC+5:45) · ${inOrAgo(Date.parse(endsIso), now)}` : 'Nepal time (UTC+5:45)')} />
            </div>
            <Field label="Who sees it" required>
              <Choice label="Who sees it" value={form.who} options={[['all', 'All tenants'], ['chosen', 'Chosen tenants']]} onChange={(who) => set({ who })} />
              {form.who === 'chosen' && (
                <div className={`mt-2 rounded-spa border px-3 py-1 space-y-1 ${shown.org_ids ? 'border-error' : 'border-border'}`}>
                  {orgs.map((o) => (
                    <div key={o.id} className="py-1.5">
                      <Checkbox label={o.name} checked={form.org_ids.includes(o.id)}
                        onChange={(e) => set({ org_ids: e.target.checked ? [...form.org_ids, o.id] : form.org_ids.filter((x) => x !== o.id) })} />
                    </div>
                  ))}
                </div>
              )}
              {form.who === 'chosen' && <div className={`font-body text-caption-1-regular mt-1 ${shown.org_ids ? 'text-error' : 'text-text-secondary'}`}>{shown.org_ids || `${form.org_ids.length} of ${orgs.length} tenants`}</div>}
            </Field>
            {preview && <Field label="Preview (what staff see)"><div className="notice-preview" data-tone={preview.tone}><NoticeContent notice={preview} /></div></Field>}
            </DrawerBody>
            <DrawerFooter>
              <Button variant="secondary" size="small" onClick={() => setForm(null)}>Cancel</Button>
              <Button variant="primary" disabled={invalid || saving} onClick={save}>
                {form.id ? 'Save' : 'Publish notice'}{invalid && hintFor()}
              </Button>
            </DrawerFooter>
          </Drawer>
        )}

        {loading ? <p className="font-body text-sm text-text-secondary">Loading…</p> : (
          <>
          <div className="hidden md:block bg-surface rounded-spa-lg shadow-spa-resting border border-border">
            {sel.count > 0 && (
              <div role="region" aria-label="Bulk actions" className="flex items-center gap-2 border-b border-separator-border px-4 py-2">
                <span className="flex-1 text-body-medium tabular-nums text-text-primary">{sel.count} selected</span>
                <Button variant="secondary" size="small" onClick={() => exportSelectedRows(tableRef.current, 'notices')}>Export selected</Button>
                <Button variant="ghost" size="small" onClick={sel.clear}>Clear</Button>
              </div>
            )}
            <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Notices" size="sm" className="font-body">
              <TableHeader>
                {selectColumn()}
                <TableColumn id="notice" isRowHeader>Notice</TableColumn>
                <TableColumn id="shows">Shows (Nepal time)</TableColumn>
                <TableColumn id="status">Status</TableColumn>
                {actionColumn()}
              </TableHeader>
              <TableBody>
                {rows.map((n) => (
                  <TableRow key={n.id} id={n.id} className="align-top">
                    {selectCell(n.message)}
                    <TableCell><div className="font-medium text-text-primary">{n.message}</div><div className=" text-text-secondary">{TONE_LABEL[n.tone]} · {who(n)}</div></TableCell>
                    <TableCell className="">{fmtNepal(n.starts_at)} → {fmtNepal(n.ends_at)}<br /><span className="text-text-secondary">{distance(n)}</span></TableCell>
                    <TableCell><StatusChip n={n} /></TableCell>
                    {actionCell(<div className="flex justify-end gap-1"><RowButtons n={n} /></div>)}
                  </TableRow>
                ))}
                {rows.length === 0 && <TableRow id="empty" isDisabled><TableCell colSpan={5} className="py-6 text-center text-text-secondary">No notices yet.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
          <ul className="md:hidden space-y-3" aria-label="Notices">
            {rows.map((n) => (
              <li key={n.id} className="bg-surface rounded-spa-lg shadow-spa-resting border border-border p-3 space-y-2 font-body text-body-2-regular">
                <div className="flex items-start justify-between gap-2"><div className="font-medium text-text-primary wrap-break-word min-w-0">{n.message}</div><StatusChip n={n} /></div>
                <div className="text-caption-1-regular text-text-secondary">{TONE_LABEL[n.tone]} · {who(n)}</div>
                <div className="text-caption-1-regular"><div>Starts {fmtNepal(n.starts_at)}</div><div>Ends {fmtNepal(n.ends_at)}</div><div className="text-text-secondary">{distance(n)}</div></div>
                <div className="flex flex-wrap gap-2 pt-1"><RowButtons n={n} /></div>
              </li>
            ))}
            {rows.length === 0 && <li className="text-center text-text-secondary py-6">No notices yet.</li>}
          </ul>
          </>
        )}
      {confirm && (
        <Modal isOpen role="alertdialog" onOpenChange={(open) => !open && setConfirm(null)}>
          <ModalHeader
            title={confirm.kind === 'end' ? 'End this notice now?' : 'Remove this notice?'}
            description={confirm.kind === 'end' ? `"${confirm.row.message}" disappears for everyone this minute.` : `"${confirm.row.message}" has not started yet. It is deleted for good.`}
          />
          <ModalFooter>
            <Button variant="secondary" onClick={() => setConfirm(null)}>Back</Button>
            <Button variant={confirm.kind === 'end' ? 'primary' : 'danger'} onClick={runConfirm}>{confirm.kind === 'end' ? 'End now' : 'Remove'}</Button>
          </ModalFooter>
        </Modal>
      )}
    </Shell>
  );
}
