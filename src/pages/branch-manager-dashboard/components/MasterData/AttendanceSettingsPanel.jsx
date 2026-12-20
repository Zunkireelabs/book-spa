import { SettingsCard, SettingsRow } from '../Settings/SettingsKit';
import { friendlyError } from '../../../../utils/friendlyError';
import Button from 'components/ui/Button';
import { CONTROL } from '../../../../components/ui/control';
import { Switch } from 'components/base/switch/switch';
import React, { useEffect, useState } from 'react';
import { fetchAttendanceSettings, setAttendanceSettings } from '../../../../services/api';

// Settings → Attendance (per branch): the two numbers the Attendance page and payroll guard read. Defaults work with no setup.
const AttendanceSettingsPanel = ({ branchId }) => {
  const [grace, setGrace] = useState('10');
  const [hours, setHours] = useState('4');
  const [expect, setExpect] = useState(false);
  const [saved, setSaved] = useState({ lateGraceMinutes: 10, openCheckoutHours: 4, expectCheckIn: false });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (!branchId) return;
    let cancelled = false;
    fetchAttendanceSettings(branchId).then(({ data }) => {
      if (cancelled || !data) return;
      setSaved(data); setGrace(String(data.lateGraceMinutes)); setHours(String(data.openCheckoutHours)); setExpect(!!data.expectCheckIn); setLoading(false);
    });
    return () => { cancelled = true; };
  }, [branchId]);

  const g = Number(grace); const h = Number(hours);
  const valid = Number.isInteger(g) && g >= 0 && g <= 120 && Number.isInteger(h) && h >= 1 && h <= 24;
  const dirty = g !== saved.lateGraceMinutes || h !== saved.openCheckoutHours || expect !== !!saved.expectCheckIn;

  const save = async () => {
    setSaving(true); setMsg(null);
    const { error } = await setAttendanceSettings({ branchId, lateGraceMinutes: g, openCheckoutHours: h, expectCheckIn: expect });
    setSaving(false);
    if (error) { setMsg({ type: 'error', text: friendlyError(error, 'Could not save.') }); return; }
    setSaved({ lateGraceMinutes: g, openCheckoutHours: h, expectCheckIn: expect });
    setMsg({ type: 'ok', text: 'Saved.' });
  };

  const box = `${CONTROL} !w-20 text-right tabular-nums`;
  return (
    <div className="space-y-3" data-testid="attendance-settings">
      <SettingsCard>
        <SettingsRow title={<span id="att-expect-label">Expect a check-in from everyone</span>} help="On: no check-in after the grace period shows as No show. Off: scheduled people count as present.">
          <Switch aria-labelledby="att-expect-label" isSelected={expect} isDisabled={loading} onChange={setExpect} />
        </SettingsRow>
        <SettingsRow htmlFor="att-grace" title={'Grace before "late"'} help="Minutes after shift start.">
          <div className="flex items-center gap-2"><input id="att-grace" type="number" min={0} max={120} value={grace} disabled={loading} onChange={(e) => setGrace(e.target.value)} className={box} /><span className="text-body-regular text-text-secondary">min</span></div>
        </SettingsRow>
        <SettingsRow htmlFor="att-open" title="Flag an open check-out after" help="Hours after the shift ends.">
          <div className="flex items-center gap-2"><input id="att-open" type="number" min={1} max={24} value={hours} disabled={loading} onChange={(e) => setHours(e.target.value)} className={box} /><span className="text-body-regular text-text-secondary">h</span></div>
        </SettingsRow>
        <div className="flex items-center justify-end gap-3 p-3">
          {!valid && <span className="text-caption-1-medium text-error">Grace is 0–120 minutes; hours are 1–24.</span>}
        {msg && <span className={`text-caption-1-medium ${msg.type === 'error' ? 'text-error' : 'text-text-secondary'}`}>{msg.text}</span>}
          <Button size="sm" loading={saving} onClick={save} disabled={!valid || !dirty || saving || loading}>{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </SettingsCard>
    </div>
  );
};
export default AttendanceSettingsPanel;
