// Platform notices in the top strip (ZNLY-466). Pure helpers so the banner, the admin page and the tests share one source of truth.
export const NOTICE_MAX = 90;
export const LABEL_MAX = 30;
export const TONES = ['celebration', 'info', 'warning'];
const TONE_RANK = { warning: 0, info: 1, celebration: 2 }; // several live at once: warning first, then info, then celebration
export const NPT_OFFSET_MIN = 345; // Nepal is UTC+5:45 all year (no daylight saving)

const ms = (iso) => Date.parse(iso);

/** The one notice to show: live now, not dismissed; warning > info > celebration, then newest. null when none. */
export function pickNotice(notices, dismissedIds, now = Date.now()) {
  const gone = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds || []);
  return (notices || [])
    .filter((n) => n && !gone.has(n.id) && ms(n.starts_at) <= now && now < ms(n.ends_at))
    .sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9) || ms(b.created_at) - ms(a.created_at))[0] || null;
}

export const isExternalLink = (url) => /^https:\/\//.test(url || '');
export const isValidLink = (url) => /^https:\/\/\S+$/.test(url) || /^\/([^/\s]\S*)?$/.test(url); // same rule as the database check

/** "2026-12-01T20:00" typed in Nepal time -> UTC ISO string; and back. */
export const nepalToIso = (local) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - NPT_OFFSET_MIN * 60000).toISOString() : null;
};
export const isoToNepal = (iso) => new Date(ms(iso) + NPT_OFFSET_MIN * 60000).toISOString().slice(0, 16);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "1 Dec 8:00 pm" in Nepal time. */
export function fmtNepal(iso) {
  const d = new Date(ms(iso) + NPT_OFFSET_MIN * 60000);
  const h = d.getUTCHours();
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** "2 h", "5 h 30 min", "1 day 15 h", "22 days 12 h": the distance between two instants. */
export function span(fromMs, toMs) {
  const mins = Math.round(Math.abs(toMs - fromMs) / 60000);
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return `${d} day${d > 1 ? 's' : ''}${h ? ` ${h} h` : ''}`;
  if (h) return `${h} h${m ? ` ${m} min` : ''}`;
  return `${m} min`;
}
export const inOrAgo = (targetMs, nowMs) => (targetMs >= nowMs ? `in ${span(nowMs, targetMs)}` : `${span(targetMs, nowMs)} ago`);

export const statusOf = (n, now = Date.now()) => (now < ms(n.starts_at) ? 'scheduled' : now < ms(n.ends_at) ? 'live' : 'ended');

/** Form check, same rules as the table's check constraints. Returns { field: message }; empty = valid. */
export function validateNotice(f) {
  const e = {};
  const msg = (f.message || '').trim();
  if (!msg) e.message = 'Write the message.';
  else if (msg.length > NOTICE_MAX) e.message = `At most ${NOTICE_MAX} characters.`;
  if (!TONES.includes(f.tone)) e.tone = 'Pick a tone.';
  if (f.link_url) {
    if (!isValidLink(f.link_url.trim())) e.link_url = 'Only https:// or a path starting with /';
    const label = (f.link_label || '').trim();
    if (!label) e.link_label = 'Add the button label.';
    else if (label.length > LABEL_MAX) e.link_label = `At most ${LABEL_MAX} characters.`;
  }
  const s = nepalToIso(f.starts), en = nepalToIso(f.ends);
  if (!s) e.starts = 'Pick a start.';
  if (!en) e.ends = 'Pick an end.';
  else if (s && ms(en) <= ms(s)) e.ends = 'The end must be after the start.';
  if (f.who === 'chosen' && !(f.org_ids || []).length) e.org_ids = 'Pick at least one tenant.';
  return e;
}
