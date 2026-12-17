import React from 'react';
import CustomerPackagesTab from './CustomerPackagesTab';
import CustomerMembershipTab from './CustomerMembershipTab';
import CustomerVouchersTab from './CustomerVouchersTab';
import { Card } from './CustomerVisitRow';
import { MEMBERSHIP_ENABLED, VOUCHER_ENABLED } from '../../../lib/featureFlags';

// Packages, membership and gift vouchers in one tab (B9-2 #4). Each section appears only when its feature is on for the
// business: membership and vouchers behind their build flags; packages have no flag, so they are always on.
const CustomerPlansTab = ({ data }) => (
  <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
    {MEMBERSHIP_ENABLED && <Card title="Membership"><CustomerMembershipTab membership={data.membership} /></Card>}
    <Card title="Packages"><CustomerPackagesTab customerId={data.customer.id} /></Card>
    {VOUCHER_ENABLED && <Card title="Gift vouchers"><CustomerVouchersTab customerId={data.customer.id} /></Card>}
  </div>
);

export default CustomerPlansTab;
