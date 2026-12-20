// Grouped settings rows: a heading over a bordered card, one setting per line.
export const SettingGroup = ({ label, note, children }) => (
  <div className="space-y-2">
    <div><h3 className="text-body-medium text-text-primary">{label}</h3>{note && <p className="text-caption-1-medium text-text-tertiary">{note}</p>}</div>
    <div className="divide-y divide-separator-border rounded-2xl border border-separator-border">{children}</div>
  </div>
);
export const SettingRow = ({ title, hint, children }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
    <div className="min-w-0 flex-1 basis-48"><div className="text-body-medium text-text-primary">{title}</div>{hint && <div className="text-caption-1-medium text-text-tertiary">{hint}</div>}</div>
    {children}
  </div>
);
