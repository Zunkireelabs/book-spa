import { describe, it, expect } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadExport } from './load.js';

describe('loadExport', () => {
  it('a boundary day exported in two files counts once, a repeated line inside one file is kept', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fresha-'));
    for (const s of ['Clients', 'Team members', 'Service Menu', 'Products', 'Sales', 'Payments']) { fs.mkdirSync(path.join(d, s)); fs.writeFileSync(path.join(d, s, 'a.csv'), 'A,B\n1,2\n'); }
    fs.mkdirSync(path.join(d, 'Appointments'));
    fs.writeFileSync(path.join(d, 'Appointments', 'a.csv'), 'Ref #,Service\n#1,Brow\n#2,Lash\n#2,Lash\n');
    fs.writeFileSync(path.join(d, 'Appointments', 'b.csv'), 'Ref #,Service\n#2,Lash\n#3,Wax\n');
    const x = loadExport(d);
    expect(x.appts.rows.map((r) => r['Ref #'])).toEqual(['#1', '#2', '#2', '#3']); expect(x.appts.overlap).toBe(1);
  });
  it('two exports: the newer row wins per Fresha key, nothing counted twice', () => {
    const mk = (appts) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fresha-'));
      for (const s of ['Clients', 'Team members', 'Service Menu', 'Products', 'Sales', 'Payments']) { fs.mkdirSync(path.join(d, s)); fs.writeFileSync(path.join(d, s, 'a.csv'), 'Client ID,Invoice #,Payment number\n1,1,1\n'); }
      fs.mkdirSync(path.join(d, 'Appointments')); fs.writeFileSync(path.join(d, 'Appointments', 'a.csv'), appts); return d; };
    const x = loadExport(`${mk('Ref #,Status\n#1,Booked\n#2,Booked\n')},${mk('Ref #,Status\n#2,Completed\n#3,Booked\n')}`);
    expect(x.appts.rows.map((r) => `${r['Ref #']}:${r.Status}`)).toEqual(['#1:Booked', '#2:Completed', '#3:Booked']);
    expect(x.payments.rows).toHaveLength(1);
  });
});
