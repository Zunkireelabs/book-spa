import React from 'react';
import CustomerPhotosTab from './CustomerPhotosTab';
import CustomerDocumentsTab from './CustomerDocumentsTab';
import { Card } from './CustomerVisitRow';

// Photos and documents (B9-2 #5). Deleting either asks first; that confirm lives in the two lists themselves, so the
// same protection applies in the Edit window's photo tab.
const CustomerFilesTab = ({ customer }) => (
  <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
    {/* the photos tab brings its own heading and Add photo button */}
    <Card><CustomerPhotosTab customerId={customer.id} branchId={customer.branchId} /></Card>
    <Card title="Documents"><CustomerDocumentsTab customerId={customer.id} branchId={customer.branchId} /></Card>
  </div>
);

export default CustomerFilesTab;
