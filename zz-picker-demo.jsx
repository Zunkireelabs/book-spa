import React from 'react';
import { createRoot } from 'react-dom/client';
import './src/styles/tailwind.css';
import InlineServicePicker from './src/pages/branch-manager-dashboard/components/calendar/InlineServicePicker';
// Local mock data only: nothing is read from or written to any database.
const mk = (cat, items) => items.map(([name, mins, price], i) => ({ id: `${cat}-${i}`, name, category: cat, duration_minutes: mins, price_npr: price }));
const nine = [
  ...mk('Brows', [['Brow Threading', 20, 500], ['Brow Tint', 10, 300], ['Brow Lamination', 45, 2200]]),
  ...mk('Lashes', [['Lash Extensions', 90, 2500], ['Lash Lift', 60, 1800]]),
  ...mk('Nails', [['Manicure', 40, 900], ['Pedicure', 50, 1200], ['Gel Polish', 30, 800]]),
  ...mk('Hair', [['Haircut', 40, 700], ['Blow Dry', 30, 600]]),
  ...mk('Facials', [['Hydrating Facial', 60, 2500]]),
  ...mk('Massage', [['Deep Tissue', 60, 3500], ['Swedish', 60, 3000]]),
  ...mk('Waxing', [['Full Leg Wax', 45, 1500]]),
  ...mk('Spa Packages', [['Bridal Package', 180, 12000]]),
  ...mk('Makeup', [['Party Makeup', 60, 3500]]),
];
const three = nine.filter((s) => ['Brows', 'Lashes'].includes(s.category));
const Box = ({ title, children }) => <div className="w-[520px] max-w-full"><p className="mb-2 text-body-medium font-body-medium text-text-primary">{title}</p><div className="rounded-[14px] border border-border bg-surface p-4">{children}</div></div>;
createRoot(document.getElementById('root')).render(
  <div className="p-6 flex flex-wrap gap-8 items-start">
    <Box title="9 categories (All categories button + top 4)"><InlineServicePicker services={nine} onPick={(id) => alert(`picked ${id}`)} /></Box>
    <Box title="2 categories (chips only)"><InlineServicePicker services={three} onPick={(id) => alert(`picked ${id}`)} /></Box>
  </div>
);
