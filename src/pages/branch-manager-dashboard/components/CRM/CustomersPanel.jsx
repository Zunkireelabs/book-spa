import React, { useEffect } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth, useViewOnly } from '../../../../contexts/AuthContext';
import Button from 'components/ui/Button';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import CustomersList from './CustomersList';
import DuplicateCustomersPanel from './DuplicateCustomersPanel';
import ManualMergeCustomersPanel from './ManualMergeCustomersPanel';

// Customers: the list (V11), plus "possible duplicates" / "manual merge" reached from the list's duplicates link
// (`?view=customers&segment=duplicates[&dup=manual]`).
const CustomersPanel = ({ branchId, readOnly = false }) => {
  const viewOnly = useViewOnly(); // ZNLY-703: no Manual Merge tab
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  // `?view=customers&customer=<id>` (from the command palette) opens that customer's detail page.
  const customerParam = searchParams.get('customer');
  useEffect(() => {
    if (customerParam) navigate(`/${orgSlug}/customers/${customerParam}`, { replace: true });
  }, [customerParam, orgSlug, navigate]);

  // ZNLY-720: view-only accounts are refused by the duplicates RPC, so the view is hidden and a typed URL lands on the list.
  const showDuplicates = !viewOnly && searchParams.get('segment') === 'duplicates';
  const dup = searchParams.get('dup') === 'manual' ? 'manual' : 'candidates';
  const setView = (patch) => { const next = new URLSearchParams(searchParams); Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k))); setSearchParams(next); };

  if (showDuplicates) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => setView({ segment: '', dup: '' })}>← Customers</Button>
          <Tabs selectedKey={dup} onSelectionChange={(k) => setView({ dup: k === 'manual' ? 'manual' : '' })} aria-label="Duplicate customers" className="-ml-2.5 w-auto flex-1">
            <TabList>
              <Tab id="candidates">Potential Duplicates</Tab>
              {!viewOnly && <Tab id="manual">Manual Merge</Tab>}
            </TabList>
          </Tabs>
        </div>
        {dup === 'manual' && !viewOnly
          ? <ManualMergeCustomersPanel branchId={profile?.branch_id || branchId} isOverall={readOnly} />
          : <DuplicateCustomersPanel orgId={profile?.org_id} role={profile?.role} branchId={profile?.branch_id} />}
      </div>
    );
  }

  return <CustomersList branchId={branchId} readOnly={readOnly} onShowDuplicates={viewOnly ? undefined : () => setView({ segment: 'duplicates', page: '' })} />;
};

export default CustomersPanel;
