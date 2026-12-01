// ZNLY-437: one frosted look for every popup. Centred dialogs render through the shared ModalShell (portalled to <body>, frosted backdrop, covers
// sidebar + header). A plain `fixed inset-0 bg-black/..` overlay inside the page is a flat grey and only covers its own stacking context.
// Only the three shared primitives may draw a backdrop: ModalShell (frosted), SidePanel (desktop no scrim, phone scrim), BottomSheet (phone sheet scrim).
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OWNERS = ['ModalShell.jsx', 'SidePanel.jsx', 'BottomSheet.jsx'];
const OWN_BACKDROP = /bg-black\/|bg-text-primary\/|backdrop-blur/;

const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : /\.jsx$/.test(f) && !/\.test\./.test(f) ? [p] : [];
});

// Lines that draw a full-screen overlay with their own dim/blur.
export function ownBackdropLines(src) {
  return src.split('\n').flatMap((line, i) => (/fixed inset-0/.test(line) && OWN_BACKDROP.test(line) ? [i + 1] : []));
}

describe('no dialog draws its own backdrop', () => {
  it('detects an own backdrop', () => {
    expect(ownBackdropLines('<div className="fixed inset-0 bg-black/40 z-modal" />')).toEqual([1]);
    expect(ownBackdropLines('<div className="fixed inset-0 z-modal-overlay modal-backdrop-frost" />')).toEqual([]);
  });
  it('every src/**/*.jsx outside ModalShell, SidePanel and BottomSheet', () => {
    const bad = walk('src')
      .filter((f) => !OWNERS.some((o) => f.endsWith('/' + o)))
      .flatMap((f) => ownBackdropLines(readFileSync(f, 'utf8')).map((n) => `${f}:${n}`));
    expect(bad).toEqual([]);
  });
});

describe('the shared primitives use the one frosted look', () => {
  it.each(['src/components/ui/BottomSheet.jsx', 'src/components/ui/SidePanel.jsx'])('%s scrim uses modal-backdrop-frost', (file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).toMatch(/fixed inset-0[^'"`\n]*modal-backdrop-frost/);
    expect(src).not.toMatch(/fixed inset-0[^'"`\n]*bg-black\/(10|30)\b(?![^'"`\n]*md:)/);
  });
});

const DIALOGS = [
  'src/pages/customer-detail/components/CustomerEditModal.jsx',
  'src/components/ui/CustomerProfileEditModal.jsx',
  'src/components/ui/PaymentModeCorrectionModal.jsx',
  'src/pages/customer-detail/components/CustomerMergeModal.jsx',
  'src/pages/customer-detail/components/CustomerMessagesModal.jsx',
  'src/components/ui/BookingActionModal.jsx',
  'src/pages/branch-manager-dashboard/components/calendar/PrintReportModal.jsx',
  'src/components/ui/PanelFormKit.jsx',
  'src/components/ui/AuthenticationModal.jsx',
  'src/components/ui/SplitPayment.jsx',
  'src/pages/branch-manager-dashboard/components/calendar/BlockScopeDialog.jsx',
  'src/pages/branch-manager-dashboard/components/MasterData/ClosedDatesPanel.jsx',
  'src/pages/branch-manager-dashboard/components/MasterData/TherapistManagementPanel.jsx',
  'src/pages/booking-management-portal/components/RescheduleModal.jsx',
  'src/pages/booking-management-portal/components/CancellationModal.jsx',
];

describe('centred dialogs use the shared ModalShell', () => {
  it.each(DIALOGS)('%s', (file) => {
    expect(readFileSync(file, 'utf8')).toMatch(/<ModalShell[\s>]/);
  });
});
