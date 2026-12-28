import { displayStatus } from '../../../../services/packagesView';

// How a fitness studio's packs read. Works for a pack type (service_ids, default_sessions) and for a sold pack (serviceIds, sessionsTotal).
const isClassPack = (p) => !!(p.service_ids || p.serviceIds);
export const packKind = (p) => (p.courseId ? 'Full course' : isClassPack(p) ? 'Class pack' : 'Private session pack');
export const worksFor = (p) => p.service?.name || p.serviceName || '—';
export const includesText = (p) => {
  const n = Number(p.default_sessions ?? p.sessionsTotal) || 0;
  return isClassPack(p) ? `${n} ${n === 1 ? 'class' : 'classes'}` : `${n} ${n === 1 ? 'session' : 'sessions'}`;
};

export const PACK_STATUS = {
  active: { label: 'Active', dot: '#10B981', pill: 'bg-[#E9F7F1] text-[#166534]' },
  ending: { label: 'Renew soon', dot: '#D97706', pill: 'bg-[#FDF3E3] text-[#92400e]' },
  used: { label: 'Used up', dot: '#9A9AA0', pill: 'bg-[#F1F1EF] text-[#515152]' },
  expired: { label: 'Expired', dot: '#DC2626', pill: 'bg-[#FDECEC] text-[#991b1b]' },
};
const ENDING_DAYS = 7;
// "Renew soon": it ends within a week, or one class is left. A place in a full course is booked to its end, so it never asks for that.
export const packStatus = (p, today) => {
  const s = displayStatus(p, today);
  if (s === 'expired') return 'expired';
  if (s === 'usedUp') return 'used';
  const days = (Date.parse(p.expiryDate) - Date.parse(today)) / 86400000;
  return !p.courseId && (days <= ENDING_DAYS || Number(p.sessionsRemaining) <= 1) ? 'ending' : 'active';
};
