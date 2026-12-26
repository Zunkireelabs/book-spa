import React from 'react';
import Icon from '../../../components/AppIcon';
import Button from 'components/ui/Button';
import { Chip } from 'components/base/badges/chip';
import { paymentStatusLabel } from '../../../utils/paymentStatusLabel';
import { shortDate } from '../../../utils/customerDirectory';
import { formatClockNow } from '../../../utils/clockTime';

export const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const dayDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return `${DOW[d.getDay()]} ${shortDate(iso)}`; };
export const longDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
// One 12-hour clock for the whole page: the same formatter the booking form's time field uses ("5:50pm").
export const clock = formatClockNow;

// Booking status → BoardUI Chip colour and the icon circle's fill (semantic tokens only).
export const STATUS_COLOR = { Completed: 'lime', Confirmed: 'cyan', 'In-Progress': 'cyan', Pending: 'yellow', Cancelled: 'rose', 'No Show': 'neutral' };
const STATUS_FILL = { Completed: 'bg-success', Confirmed: 'bg-primary', 'In-Progress': 'bg-primary', Pending: 'bg-warning', Cancelled: 'bg-error', 'No Show': 'bg-text-tertiary' };
const TONE_COLOR = { success: 'lime', warning: 'yellow', neutral: 'neutral' };

// BoardUI profile look: a soft panel, white inner rows, a coloured icon circle, a date pill.
// `title` is the small grey label; `headline` + `sub` the big figure under it; `link` / `action` the control at the right.
export const Card = ({ title, headline, sub, link, onLink, action, className = '', children }) => (
  <section className={`flex w-full min-w-0 flex-col gap-3 rounded-[20px] border border-separator-border bg-background-primary-default px-3 py-2.5 ${className}`}>
    {(title || headline || action || link) && <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-body-medium text-text-secondary">{title}</p>
        {headline && <div className="flex items-baseline gap-1"><p className="text-title-1-medium whitespace-nowrap tabular-nums text-text-primary">{headline}</p>{sub && <span className="text-caption-1-medium text-text-secondary">{sub}</span>}</div>}
      </div>
      {action || (link && <Button variant="secondary" size="sm" onClick={onLink}>{link}</Button>)}
    </div>}
    <div className="flex flex-col gap-3">{children}</div>
  </section>
);

export const Inner = ({ className = '', children, ...rest }) => (
  <div className={`flex items-center gap-3 rounded-2lg border border-separator-border p-3 ${className}`} {...rest}>{children}</div>
);
export const Circle = ({ icon, fill = 'bg-primary' }) => (
  <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${fill}`}><Icon name={icon} size={18} className="text-white" /></span>
);
export const DatePill = ({ children }) => <span className="shrink-0 whitespace-nowrap rounded-md bg-background-secondary-default px-1.5 py-px text-body-medium text-text-secondary">{children}</span>;
export const EmptyRow = ({ children }) => <Inner><p className="text-body-regular text-text-secondary">{children}</p></Inner>;

// A booking row: icon circle, service · staff, date pill, status and money chips, amount. Opens the right-hand booking panel (never navigates away).
export const VisitRow = ({ date, time, service, staff, status, amount, chip, tone = 'neutral', onOpen }) => (
  <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-2lg border border-separator-border p-3 text-start hover:bg-background-primary-hover">
    <Circle icon="Scissors" fill={STATUS_FILL[status] || 'bg-text-tertiary'} />
    <span className="min-w-0 flex-1"><span className="block line-clamp-2 break-words text-body-medium text-text-primary">{service}</span><span className="block line-clamp-2 break-words text-body-2-regular text-text-secondary">{[staff, time].filter(Boolean).join(' · ')}</span></span>
    <DatePill>{date}</DatePill>
    <span className="hidden sm:block"><Chip variant="bold" color={STATUS_COLOR[status] || 'neutral'}>{status}</Chip></span>
    {chip && <span className="hidden md:block"><Chip variant="bold" color={TONE_COLOR[tone] || tone}>{chip}</Chip></span>}
    <span className="w-[92px] shrink-0 text-end text-body-medium tabular-nums text-text-primary">{amount}</span>
  </button>
);

// Money words for a booking's chip: what is still due, else the shared payment label (ZNLY-227).
export const visitMoney = (h, owedById) => {
  const owed = owedById?.[h.bookingId];
  if (owed) return { text: `${npr(owed.amountDue)} due`, tone: 'warning' };
  const p = paymentStatusLabel(h);
  return { text: p.label, tone: p.tone };
};
