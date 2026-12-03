import { describe, it, expect } from 'vitest';
import { ACCESS_AREAS, AREA_ROLES, canOpenArea, isEditableCell, withCell } from './roleAccess';

describe('roleAccess', () => {
  it('keeps today\'s access when nothing is denied', () => {
    for (const role of ['manager', 'admin_viewer', 'admin']) for (const a of ['staff', 'reports', 'settings']) expect(canOpenArea(role, a, undefined)).toBe(true);
    expect(canOpenArea('admin_viewer', 'payroll', {})).toBe(true);
    expect(canOpenArea('admin', 'payroll', null)).toBe(true);
  });
  it('does not give access a role never had (the — cells)', () => {
    expect(canOpenArea('manager', 'payroll', {})).toBe(false);
    for (const a of ACCESS_AREAS) expect(canOpenArea('staff', a, {})).toBe(false);
    // a stored "true" or a forged key can never grant
    expect(canOpenArea('manager', 'payroll', { manager: { payroll: true } })).toBe(false);
    expect(canOpenArea('staff', 'reports', { staff: { reports: true } })).toBe(false);
  });
  it('takes access away per role and area', () => {
    const ra = { manager: { reports: false } };
    expect(canOpenArea('manager', 'reports', ra)).toBe(false);
    expect(canOpenArea('manager', 'settings', ra)).toBe(true);
    expect(canOpenArea('admin_viewer', 'reports', ra)).toBe(true);
  });
  it('admin can never lose anything', () => {
    const ra = { admin: { reports: false, settings: false, payroll: false, staff: false } };
    for (const a of ACCESS_AREAS) expect(canOpenArea('admin', a, ra)).toBe(true);
    expect(isEditableCell('admin', 'reports')).toBe(false);
    expect(withCell(ra, 'admin', 'reports', false)).toEqual(ra);
  });
  it('ignores unknown keys', () => {
    expect(canOpenArea('manager', 'reports', { manager: { dashboard: false } })).toBe(true);
    expect(canOpenArea('manager', 'nope', {})).toBe(false);
  });
  it('withCell stores denials only and cleans up', () => {
    const off = withCell({}, 'manager', 'reports', false);
    expect(off).toEqual({ manager: { reports: false } });
    expect(withCell(off, 'manager', 'reports', true)).toEqual({});
    expect(withCell({}, 'manager', 'payroll', false)).toEqual({}); // manager has no payroll today
    expect(AREA_ROLES.payroll).not.toContain('manager');
  });
});

import { getNav } from 'navigation/navRegistry';
describe('getNav with roleAccess', () => {
  const ids = (role, ra) => { const n = getNav({ role, roleAccess: ra }); return [...n.sections.flatMap((s) => s.items), ...n.footer].map((i) => i.id); };
  it('keeps every area by default and drops only what is denied', () => {
    expect(ids('manager', undefined)).toEqual(expect.arrayContaining(['reports', 'settings', 'therapists']));
    const off = ids('manager', { manager: { reports: false } });
    expect(off).not.toContain('reports');
    expect(off).toContain('settings');
    expect(ids('admin_viewer', { manager: { reports: false } })).toContain('reports');
    expect(ids('admin', { admin: { reports: false } })).toContain('reports');
    expect(ids('admin_viewer', { admin_viewer: { payroll: false } })).not.toContain('payroll');
  });
});
