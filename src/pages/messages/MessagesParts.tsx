// Customer messages (ZNLY-812): list rows, thread and customer details, on BoardUI parts. Presentation only; index.jsx loads.
// shortcut: AI summary, suggested booking, draft and the buttons without a handler are design only, so local dev shows them
// and builds do not (DEMO). Wire each when it has a backend.
import { Link } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { RiGlobalLine, RiWhatsappLine, RiInstagramLine, RiFacebookCircleLine, RiFilter3Line, RiSendPlaneFill, RiAddLine, RiCheckDoubleLine, RiCalendarLine, RiPhoneLine, RiMailLine, RiMessage2Line, RiUserLine, RiSearchLine, RiMoreLine, RiBellLine, RiArrowDownSLine, RiFlashlightLine, RiChat3Line, RiSparklingLine, RiPushpinLine, RiEditLine, RiTimeLine, RiMapPinLine, RiCheckLine, RiArrowLeftLine, RiStore2Line } from "@remixicon/react";
import { Avatar } from "@/components/base/avatar/avatar";
import { Chip, CHIP_COLORS, type ChipColor } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { Switch } from "@/components/base/switch/switch";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { cx } from "@/utils/cx";
import { formatClockIsoNow, formatStampNow } from "@/utils/clockTime";

export const CHANNELS = {
  marketplace: { label: "Marketplace", icon: RiStore2Line, color: "marketplace" },
  website: { label: "Website", icon: RiGlobalLine, color: "cyan" },
  whatsapp: { label: "WhatsApp", icon: RiWhatsappLine, color: "lime" },
  instagram: { label: "Instagram", icon: RiInstagramLine, color: "rose" },
  facebook: { label: "Facebook", icon: RiFacebookCircleLine, color: "blue" },
} as const;
export type Channel = keyof typeof CHANNELS;
export type Convo = { id: string; channel: Channel; name: string; customer_id: string | null; status: "open" | "closed"; unread_count: number; last_message_at: string; last_body: string | null; came_from: string | null; assignee_name: string | null };
export type Attachment = { type: string; url: string | null };
export type Message = { id: string; direction: "in" | "out"; body: string; attachments?: Attachment[]; status: string; created_at: string };
type Booking = { id: string; date: string; service: string };
export type Customer = { phone?: string | null; email?: string | null; notes?: string | null; upcoming?: Booking | null; recent?: Booking[] };

const DEMO = import.meta.env.DEV;
const COLORS = ["blue", "lime", "pink", "neutral"] as const;
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
const colorOf = (name: string) => COLORS[(name.charCodeAt(0) || 0) % COLORS.length];
const via = (c: Convo) => `${CHANNELS[c.channel].label}${c.came_from ? ` · from ${c.came_from}` : ""}`;

const Sample = () => <Chip variant="caption" color="yellow">Sample</Chip>;
const firstName = (name: string) => name.split(" ")[0];

/* The small site mark on the avatar's corner: tells at a glance where the customer wrote from. */
function SourceDot({ channel }: { channel: Channel }) {
  const I = CHANNELS[channel].icon;
  return <span className={cx("absolute -bottom-0.5 -end-0.5 grid size-4 place-items-center rounded-full border border-background-primary-default", CHIP_COLORS[CHANNELS[channel].color])}><I className="size-2.5" aria-hidden /></span>;
}
export const Person = ({ c, size = "md" }: { c: Convo; size?: "md" | "lg" }) => <span className="relative shrink-0"><Avatar size={size} color={colorOf(c.name)} initials={initials(c.name)} style={{ fontSize: 12 }} /><SourceDot channel={c.channel} /></span>;

/* One conversation row: avatar with the site mark, name, last message, a status chip, and a count when unread. */
export function ConvoRow({ c, on, onPick }: { c: Convo; on: boolean; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} className={cx("flex items-start gap-3 rounded-2xl px-2.5 py-2.5 text-start", on ? "bg-background-secondary-default" : "hover:bg-background-primary-hover")}>
      <Person c={c} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center justify-between gap-2"><b className="truncate text-body-medium text-text-primary">{c.name}</b><span className={cx("shrink-0 text-caption-1-regular", c.unread_count ? "text-primary" : "text-text-tertiary")}>{formatStampNow(c.last_message_at, false)}</span></span>
        <span className="flex items-center justify-between gap-2"><span className={cx("truncate text-body-regular", c.unread_count ? "text-text-primary" : "text-text-secondary")}>{c.last_body}</span>{c.unread_count ? <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-caption-1-semibold text-white">{c.unread_count}</span> : null}</span>
        <span className="flex items-center gap-1.5"><Chip variant="caption" color={CHANNELS[c.channel].color}>{CHANNELS[c.channel].label}</Chip><Chip variant="caption" color={c.status === "closed" ? "neutral" : c.unread_count ? "lime" : "blue"}>{c.status === "closed" ? "Closed" : c.unread_count ? "New message" : "Open"}</Chip><span className="truncate text-caption-1-regular text-text-tertiary">{c.assignee_name || "Unassigned"}</span></span>
      </span>
    </button>
  );
}
/* The list in two groups: what still needs a reply first. */
export function ConvoList({ rows, on, onPick }: { rows: Convo[]; on?: string; onPick: (id: string) => void }) {
  const groups: [string, Convo[]][] = [["Needs reply", rows.filter((c) => c.unread_count)], ["Earlier", rows.filter((c) => !c.unread_count)]];
  if (!rows.length) return <p className="px-2.5 py-3 text-body-regular text-text-secondary">No conversations.</p>;
  return (
    <>
      {groups.filter(([, r]) => r.length).map(([g, r]) => (
        <div key={g} className="flex flex-col gap-0.5">
          <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-caption-1-medium text-text-tertiary">{g}<span className="font-normal">{r.length}</span></p>
          {r.map((c) => <ConvoRow key={c.id} c={c} on={on === c.id} onPick={() => onPick(c.id)} />)}
        </div>
      ))}
    </>
  );
}

const Bubble = ({ mine, children, t, c, failed }: { mine?: boolean; children: React.ReactNode; t: string; c?: Convo; failed?: boolean }) => (
  <div className={cx("flex max-w-[78%] max-sm:max-w-[88%] items-end gap-2", mine ? "ms-auto" : "")}>
    {!mine && c && <Avatar size="xs" color={colorOf(c.name)} initials={initials(c.name)[0]} className="mb-5 shrink-0" />}
    <div className={cx("flex flex-col gap-1", mine ? "items-end" : "items-start")}>
      <div className={cx("whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-body-regular", mine ? "rounded-br-md bg-primary text-white" : "rounded-bl-md bg-background-secondary-default text-text-primary")}>{children}</div>
      <span className="flex items-center gap-1 text-caption-1-regular text-text-tertiary">{t}{mine && (failed ? <span className="text-text-error-primary">· Not sent</span> : <RiCheckDoubleLine className="size-3.5 text-primary" aria-hidden />)}</span>
    </div>
  </div>
);
// Only https links are followed. shortcut: Meta's media links expire; copy the files to storage if spas need old ones.
const Files = ({ files }: { files: Attachment[] }) => (
  <>
    {files.filter((f) => f.url?.startsWith("https://")).map((f) => (
      <a key={f.url} href={f.url!} target="_blank" rel="noopener noreferrer" className="block underline">
        {f.type === "image" ? <img src={f.url!} alt="Sent image" loading="lazy" className="my-1 max-h-60 rounded-lg" /> : `Open ${f.type}`}
      </a>
    ))}
  </>
);
const Event = ({ children }: { children: React.ReactNode }) => <p className="flex items-center gap-3 text-caption-1-regular text-text-tertiary before:h-px before:flex-1 before:bg-separator-border after:h-px after:flex-1 after:bg-separator-border">{children}</p>;

const draftsFor = (name: string) => ({ Shorter: "Booked for 4pm tomorrow with Tara. Yes, parking is free.", Friendlier: `Lovely, ${name}! You are booked with Tara tomorrow at 4pm. There is free parking behind the studio. See you soon!`, "नेपाली": `ठीक छ ${name}! भोलि दिउँसो ४ बजे तारासँग बुक गरियो। स्टुडियो पछाडि निःशुल्क पार्किङ छ।` });
type Tone = keyof ReturnType<typeof draftsFor>;

export function Thread({ c, messages, onReply, onToggleStatus, onBack, onDetails, onNewBooking }: { c: Convo; messages: Message[] | null; onReply: (body: string) => Promise<boolean>; onToggleStatus: () => void; onBack: () => void; onDetails: () => void; onNewBooking?: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [messages]);
  const [tone, setTone] = useState<Tone>("Shorter");
  const [draftOpen, setDraftOpen] = useState(false); // phone: the draft card is opened on demand so the reply box stays small
  const first = firstName(c.name);
  const drafts = draftsFor(first);
  const I = CHANNELS[c.channel].icon;
  const site = CHANNELS[c.channel].label;
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    if (await onReply(text.trim())) setText(""); // a failed send keeps what was typed
    setSending(false);
  };
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col rounded-[20px] border border-separator-border bg-background-primary-default gap-2 p-2.5 max-lg:rounded-none max-lg:border-0 max-lg:p-0">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <Button variant="ghost" size="small" iconOnly leadingIcon={RiArrowLeftLine} aria-label="Back to the list" className="lg:hidden" onClick={onBack} />
        <span className="me-auto flex min-w-0 shrink items-center gap-2 overflow-hidden rounded-full bg-background-primary-default py-1 pe-3 ps-1 border border-separator-border"><Person c={c} /><span className="min-w-[4.5rem] truncate text-body-medium text-text-primary">{c.name}</span><Chip variant="caption" color={c.status === "open" ? "lime" : "neutral"}>{c.status === "open" ? "Open" : "Closed"}</Chip><Chip variant="caption" color={CHANNELS[c.channel].color} className="shrink-0 gap-1 max-sm:hidden"><I className="size-3.5" aria-hidden />{site}</Chip></span>
        <span className="flex shrink-0 items-center gap-0.5">{onNewBooking && <Button variant="secondary" size="small" leadingIcon={RiCalendarLine} className="max-sm:hidden" onClick={onNewBooking}>New booking</Button>}<Button variant="secondary" size="small" leadingIcon={RiUserLine} aria-label="View profile" onClick={onDetails}>Profile</Button><Dropdown><DropdownTrigger aria-label="More" className="grid size-8 place-items-center rounded-full text-text-secondary hover:bg-background-primary-hover"><RiMoreLine className="size-4" aria-hidden /></DropdownTrigger><DropdownPopover aria-label="Conversation actions" placement="bottom end" className="w-[220px] p-2"><DropdownGroup>{onNewBooking && <DropdownItem onSelect={onNewBooking} className="px-2 py-1.5 sm:hidden"><span className="flex items-center gap-2 text-body-medium text-text-primary"><RiCalendarLine className="size-4" aria-hidden />New booking</span></DropdownItem>}<DropdownItem onSelect={onToggleStatus} className="px-2 py-1.5"><span className="flex items-center gap-2 text-body-medium text-text-primary"><RiCheckDoubleLine className="size-4" aria-hidden />{c.status === "open" ? "Close conversation" : "Reopen conversation"}</span></DropdownItem></DropdownGroup></DropdownPopover></Dropdown></span>
      </div>
        {DEMO && (
      <div className="flex shrink-0 items-center gap-2 rounded-xl bg-background-primary-default px-3 py-2 border border-separator-border">
        <RiSparklingLine className="size-4 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 text-body-regular text-text-secondary max-sm:line-clamp-2"><b className="font-medium text-text-primary">Summary · </b>Wants a 60 min deep tissue tomorrow at 4pm and asks about parking. Tara G. is free then.</p>
        <span className="ms-auto shrink-0 max-sm:hidden"><Sample /></span>
      </div>
        )}
      <div ref={log} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-1 [&>:first-child]:mt-auto">
        <Event>Started from {site}</Event>
        {(messages || []).map((m) => <Bubble key={m.id} mine={m.direction === "out"} failed={m.status === "failed" || m.status === "queued"} c={c} t={formatClockIsoNow(m.created_at)}>{m.body}<Files files={m.attachments || []} /></Bubble>)}
        {DEMO && (
        <div className="flex w-full max-w-[560px] shrink-0 flex-col gap-1.5 rounded-xl bg-background-primary-default p-2.5 border border-separator-border">
          <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-caption-1-medium text-text-secondary"><span className="grid size-5 place-items-center rounded-md bg-background-secondary-default text-primary"><RiSparklingLine className="size-3.5" aria-hidden /></span>Suggested booking</span><Sample /></div>
          <div className="flex items-baseline justify-between gap-3"><div className="min-w-0 truncate"><b className="text-body-medium text-text-primary">Deep tissue 60 min</b><span className="text-body-regular text-text-secondary"> · Matches what {first} asked for</span></div><b className="shrink-0 whitespace-nowrap text-body-medium text-text-primary">NPR 3,500</b></div>
          <div className="grid grid-cols-[1.3fr_1fr_1fr] gap-1.5 max-sm:grid-cols-1">
            {([[RiCalendarLine, "When", "Tomorrow 4pm"], [RiMapPinLine, "Where", "Lazimpat"], [RiUserLine, "With", "Tara G."]] as const).map(([Ic, l, v]) => <div key={l} className="flex min-w-0 items-center gap-1.5 rounded-lg bg-background-secondary-default px-2 py-1.5" title={`${l}: ${v}`}><Ic className="size-3.5 shrink-0 text-text-tertiary" aria-hidden /><b className="truncate text-body-medium text-text-primary">{v}</b></div>)}
          </div>
          <div className="flex gap-2"><Button size="small" leadingIcon={RiCheckLine} className="flex-1">Confirm booking</Button><Button variant="secondary" size="small">Change</Button></div>
          <p className="flex items-center gap-1.5 text-caption-1-regular text-text-tertiary"><RiWhatsappLine className="size-3.5" aria-hidden />{first} gets a confirmation on WhatsApp</p>
        </div>
        )}
      </div>
      {c.came_from === "assistant-chat" ? (
        <p className="shrink-0 rounded-2xl border border-separator-border bg-background-primary-default p-3 text-caption-1-regular text-text-secondary">The Zennly assistant answers this visitor. You can read the chat here; you cannot reply to it.</p>
      ) : (
      <form onSubmit={send} className="flex shrink-0 flex-col gap-2.5 rounded-2xl bg-background-primary-default p-3 border border-separator-border">
        {DEMO && !text && (
          <div className={cx("flex-col gap-2 rounded-xl border border-primary/30 bg-background-secondary-default p-3", draftOpen ? "flex" : "flex max-sm:hidden")}>
            <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-caption-1-medium text-text-secondary"><span className="flex items-center gap-1.5"><RiSparklingLine className="size-3.5 text-primary" aria-hidden />AI draft · uses the booking above</span><span className="text-text-tertiary max-sm:hidden">Check before sending</span></p>
            <p className="text-body-regular text-text-primary">{drafts[tone]}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button type="button" size="small" onClick={() => setText(drafts[tone])}>Use draft</Button>
              {(Object.keys(drafts) as Tone[]).map((t) => <button key={t} type="button" onClick={() => setTone(t)} className={cx("rounded-full border px-3 py-1 text-body-regular", tone === t ? "border-primary bg-background-primary-default text-primary" : "border-separator-border bg-background-primary-default text-text-primary hover:bg-background-primary-hover")}>{t}</button>)}
            </div>
          </div>
        )}
        <input aria-label="Reply" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${first} on ${site}`} className="border-0 bg-transparent p-0 text-caption-1-regular text-text-primary shadow-none outline-none placeholder:text-text-tertiary max-lg:text-base" />
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1">{DEMO && <><Button type="button" variant="ghost" size="small" iconOnly leadingIcon={RiAddLine} aria-label="Attach" className="rounded-full bg-background-secondary-default" />{!text && <Button type="button" variant="ghost" size="small" iconOnly leadingIcon={RiSparklingLine} aria-label="AI draft" className="rounded-full bg-background-secondary-default sm:hidden" onClick={() => setDraftOpen((o) => !o)} />}<Button type="button" variant="ghost" size="small" leadingIcon={RiFlashlightLine}>Quick replies</Button>{text && <Button type="button" variant="ghost" size="small" leadingIcon={RiSparklingLine} onClick={() => setText("")}>New AI draft</Button>}</>}</span>
          <Button type="submit" size="small" iconOnly leadingIcon={RiSendPlaneFill} aria-label="Send" className="rounded-full" isDisabled={!text.trim() || sending} />
        </div>
      </form>
      )}
    </section>
  );
}

/* A white card of label/value rows, as in the template's details panel. */
const Card = ({ children }: { children: React.ReactNode }) => <div className="flex flex-col divide-y divide-separator-border rounded-2xl bg-background-primary-default px-3.5 border border-separator-border">{children}</div>;
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex items-center justify-between gap-3 py-2.5"><span className="shrink-0 text-caption-1-regular text-text-primary">{label}</span><span className="min-w-0 truncate rounded-lg bg-background-secondary-default px-2.5 py-1.5 text-body-regular text-text-primary">{children}</span></div>;
export function CustomerDetails({ c, customer, profileHref, onToggleStatus }: { c: Convo; customer: Customer | null; profileHref: string | null; onToggleStatus: () => void }) {
  const I = CHANNELS[c.channel].icon;
  const bookings = [...(customer?.upcoming ? [customer.upcoming] : []), ...(customer?.recent || [])];
  return (
    <div className="flex min-h-full flex-col gap-2">
      <div className="flex flex-col items-center gap-2.5 rounded-2xl bg-background-primary-default px-4 pb-4 pt-5 text-center border border-separator-border">
        <Avatar size="lg" color={colorOf(c.name)} initials={initials(c.name)} className="!size-16" />
        <div><b className="block text-body-medium text-text-primary">{c.name}</b><span className="text-body-regular text-text-secondary">{profileHref ? "Customer" : "Not matched to a customer"}</span></div>
        <div className="flex gap-1.5">{(Object.keys(CHANNELS) as Channel[]).map((s) => { const J = CHANNELS[s].icon; return <span key={s} title={CHANNELS[s].label} className={cx("grid size-9 place-items-center rounded-full", CHIP_COLORS[CHANNELS[s].color], s === c.channel && "ring-2 ring-current")}><J className="size-4" aria-hidden /></span>; })}</div>
        <p className="flex items-center gap-1 text-caption-1-regular text-text-tertiary"><I className="size-3" aria-hidden />Came from {via(c)}</p>
        {!profileHref ? <Button variant="secondary" size="small" leadingIcon={RiUserLine} className="w-full" isDisabled>Open customer profile</Button> : <Link to={profileHref} className="flex w-full items-center justify-center gap-1.5 rounded-full border border-border-button-default py-1.5 text-body-medium text-text-primary"><RiUserLine className="size-4" aria-hidden />Open customer profile</Link>}
      </div>
      <div className="flex flex-col gap-2 rounded-2xl bg-status-yellow-background p-3.5 text-status-yellow-text">
        <p className="flex items-center justify-between gap-2 text-caption-1-medium"><span className="flex items-center gap-1.5"><RiPushpinLine className="size-3.5" aria-hidden />Private note · staff only</span>{DEMO && <button type="button" aria-label="Edit note" className="grid size-6 place-items-center rounded-md hover:bg-black/5"><RiEditLine className="size-3.5" aria-hidden /></button>}</p>
        <p className="text-body-medium">{customer?.notes || "No note yet."}</p>
      </div>
      <Card><Field label="Phone">{customer?.phone || "—"}</Field><Field label="Email">{customer?.email || "—"}</Field></Card>
      <Card>
        <div className="flex items-center justify-between py-2.5"><span className="flex items-center gap-2 text-body-regular text-text-primary"><RiUserLine className="size-[18px] text-text-secondary" aria-hidden />Handled by</span><span className="flex items-center gap-1 rounded-lg bg-background-secondary-default px-2.5 py-1.5 text-body-regular text-text-primary">{c.assignee_name || "Unassigned"}{DEMO && <RiArrowDownSLine className="size-3.5" aria-hidden />}</span></div>
        {DEMO && (
        <div className="flex items-center justify-between gap-3 py-2.5"><span className="flex items-start gap-2"><RiBellLine className="mt-0.5 size-[18px] text-text-secondary" aria-hidden /><span><b className="block text-body-regular font-normal text-text-primary">Notifications</b><span className="text-caption-1-regular text-text-tertiary">Tell me when they reply.</span></span></span><Switch aria-label="Notifications" defaultSelected /></div>
        )}
      </Card>
      <Card>
        <p className="pt-2.5 text-caption-1-regular text-text-tertiary">Recent bookings</p>
        {!bookings.length && <p className="py-2.5 text-body-regular text-text-secondary">No bookings yet.</p>}
        {bookings.map((b) => <div key={b.id} className="flex items-center justify-between gap-2 py-2.5 text-body-regular text-text-primary"><span className="flex min-w-0 items-center gap-2"><RiCalendarLine className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="truncate">{b.service}</span></span><span className="shrink-0 text-text-secondary">{new Date(`${b.date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span></div>)}
      </Card>

      <div className="mt-auto"><Button variant="secondary" size="small" leadingIcon={RiCheckDoubleLine} className="w-full" onClick={onToggleStatus}>{c.status === "open" ? "Close conversation" : "Reopen conversation"}</Button></div>
    </div>
  );
}

