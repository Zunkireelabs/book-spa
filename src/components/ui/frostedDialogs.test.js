// ZNLY-437: these dialogs use the shared ModalShell (portalled to <body>, frosted backdrop, covers sidebar + header), never their own
// `fixed inset-0 bg-black/..` overlay. A plain fixed overlay inside the page only covers its own stacking context and is a flat grey.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const DIALOGS = [
  'src/pages/customer-detail/components/CustomerEditModal.jsx',
  'src/components/ui/CustomerProfileEditModal.jsx',
  'src/components/ui/PaymentModeCorrectionModal.jsx',
  'src/pages/customer-detail/components/CustomerMergeModal.jsx',
  'src/pages/customer-detail/components/CustomerMessagesModal.jsx',
  'src/components/ui/BookingActionModal.jsx',
  'src/pages/branch-manager-dashboard/components/calendar/PrintReportModal.jsx',
];

describe('dialogs use the shared frosted ModalShell', () => {
  it.each(DIALOGS)('%s', (file) => {
    const src = readFileSync(file, 'utf8');
    expect(src, 'must render through ModalShell').toMatch(/<ModalShell[\s>]/);
    expect(src, 'must not draw its own full-screen overlay').not.toMatch(/fixed inset-0/);
    expect(src, 'must not dim with its own black/blur backdrop').not.toMatch(/bg-black\/|bg-text-primary\/\d+[^'"`]*backdrop-blur|backdrop-blur-sm/);
  });
});
