// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let viewOnly = false;
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { org_id: 'o', role: viewOnly ? 'admin_viewer' : 'admin', branch_id: 'b' } }),
  useViewOnly: () => viewOnly,
}));
vi.mock('./CustomersList', () => ({ default: ({ onShowDuplicates }) => <div>list{onShowDuplicates ? ' with-duplicates-button' : ''}</div> }));
vi.mock('./DuplicateCustomersPanel', () => ({ default: () => <div>duplicates-panel</div> }));
vi.mock('./ManualMergeCustomersPanel', () => ({ default: () => <div>manual-merge-panel</div> }));

import CustomersPanel from './CustomersPanel';

const at = (search) => render(<MemoryRouter initialEntries={[`/o/dashboard${search}`]}><CustomersPanel branchId="b" /></MemoryRouter>);

describe('CustomersPanel view-only (ZNLY-720)', () => {
  beforeEach(() => { viewOnly = false; });
  afterEach(cleanup);

  it('view-only: no duplicates entry on the list', () => {
    viewOnly = true;
    at('?view=customers');
    expect(screen.getByText('list')).toBeTruthy();
  });
  it('view-only: segment=duplicates and dup=manual fall back to the list, no duplicates panel', () => {
    viewOnly = true;
    at('?view=customers&segment=duplicates&dup=manual');
    expect(screen.getByText('list')).toBeTruthy();
    expect(screen.queryByText('duplicates-panel')).toBeNull();
    expect(screen.queryByText('manual-merge-panel')).toBeNull();
  });
  it('admin keeps the entry and the duplicates view', () => {
    at('?view=customers');
    expect(screen.getByText('list with-duplicates-button')).toBeTruthy();
  });
  it('admin: segment=duplicates opens the duplicates panel', () => {
    at('?view=customers&segment=duplicates');
    expect(screen.getByText('duplicates-panel')).toBeTruthy();
  });
});
