// ZNLY-411: which roles can open which area. ONE rule, used by every gate (sidebar, palette, view router, Settings / Reports /
// area tabs, dashboard links). Access can only be TAKEN AWAY: AREA_ROLES is today's access, roleAccess (organizations.settings.role_access)
// holds denials only, e.g. { manager: { reports: false } }. Missing = allowed. Admin always keeps everything.
export const ACCESS_AREAS = ['staff', 'reports', 'settings', 'payroll'];

// Today's access per area (what a role has before the owner changes anything). A role not listed has no access: the "—" cells.
export const AREA_ROLES = {
  staff: ['manager', 'admin', 'admin_viewer'],
  reports: ['manager', 'admin', 'admin_viewer'],
  settings: ['manager', 'admin', 'admin_viewer'],
  payroll: ['admin', 'admin_viewer'],
};

// Roles an admin can switch (admin is fixed "Always"; staff has none of these areas today).
export const EDITABLE_ROLES = ['manager', 'admin_viewer'];

export const canOpenArea = (role, areaId, roleAccess) => {
  if (!AREA_ROLES[areaId]?.includes(role)) return false;
  if (role === 'admin') return true;
  return roleAccess?.[role]?.[areaId] !== false;
};

// Can the owner switch this cell? Only where the role has the area today, and never for admin.
export const isEditableCell = (role, areaId) => EDITABLE_ROLES.includes(role) && !!AREA_ROLES[areaId]?.includes(role);

// The denial map after switching one cell (only `false` is ever stored; switching back on removes the key).
export const withCell = (roleAccess, role, areaId, allowed) => {
  if (!isEditableCell(role, areaId)) return roleAccess || {};
  const next = { ...(roleAccess || {}), [role]: { ...(roleAccess?.[role] || {}) } };
  if (allowed) delete next[role][areaId]; else next[role][areaId] = false;
  if (Object.keys(next[role]).length === 0) delete next[role];
  return next;
};
