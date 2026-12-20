// Customer messages (the Assistant tab's "Customer messages" row): list rows, thread and customer details, on BoardUI parts
// (Avatar, Chip, Button, Switch). SAMPLE DATA ONLY: there are no conversation tables yet (needs its own migration + a way to receive
// messages from each site), so nothing here reads or writes the database.
import { useState } from "react";
import { RiGlobalLine, RiWhatsappLine, RiInstagramLine, RiFacebookCircleLine, RiFilter3Line, RiSendPlaneFill, RiAddLine, RiCheckDoubleLine, RiCalendarLine, RiPhoneLine, RiMailLine, RiMessage2Line, RiUserLine, RiSearchLine, RiMoreLine, RiShareBoxLine, RiBellLine, RiArrowDownSLine, RiFlashlightLine, RiChat3Line, RiSparklingLine, RiPushpinLine, RiEditLine, RiTimeLine, RiMapPinLine, RiCheckLine } from "@remixicon/react";
import { Avatar } from "@/components/base/avatar/avatar";
import { Chip, type ChipColor } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Switch } from "@/components/base/switch/switch";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { cx } from "@/utils/cx";
export type Src = "nuadthai.com" | "WhatsApp" | "Instagram" | "Facebook";
export const SRC: Record<Src, { icon: typeof RiGlobalLine; color: ChipColor }> = {
  "nuadthai.com": { icon: RiGlobalLine, color: "blue" },
  WhatsApp: { icon: RiWhatsappLine, color: "lime" },
  Instagram: { icon: RiInstagramLine, color: "rose" },
  Facebook: { icon: RiFacebookCircleLine, color: "cyan" },
};
export type Convo = { id: string; name: string; init: string; color: "blue" | "lime" | "pink" | "neutral"; last: string; when: string; src: Src; tag: string; tagColor: ChipColor; unread?: number; who: string; closed?: boolean };
export const CONVOS: Convo[] = [
  { id: "1", name: "Sabin Yadav", init: "SY", color: "pink", last: "Can I book a 60 min deep tissue tomorrow at 4pm?", when: "2m", src: "WhatsApp", tag: "New booking", tagColor: "lime", unread: 2, who: "Tara G." },
  { id: "2", name: "Jamuna Silwal", init: "JS", color: "blue", last: "Do you have a couple package for Saturday?", when: "1h", src: "nuadthai.com", tag: "Question", tagColor: "blue", unread: 1, who: "Sami R." },
  { id: "3", name: "Vivan Roy", init: "VR", color: "neutral", last: "Thanks! See you at 11.", when: "3h", src: "Instagram", tag: "Confirmed", tagColor: "neutral", who: "Tara G.", closed: true },
  { id: "4", name: "Aasha Sah", init: "AS", color: "lime", last: "I want to move my booking to Friday.", when: "1d", src: "Facebook", tag: "Reschedule", tagColor: "yellow", who: "Sami R." },
  { id: "5", name: "Kamal Yadav", init: "KY", color: "blue", last: "Is the Patan branch open on Sunday?", when: "2d", src: "nuadthai.com", tag: "Question", tagColor: "blue", who: "Unassigned" },
  { id: "6", name: "Siraya Gurung", init: "SG", color: "pink", last: "Here is my gift voucher number.", when: "3d", src: "WhatsApp", tag: "Voucher", tagColor: "purple", who: "Tara G.", closed: true },
];

/* The small site mark on the avatar's corner: tells at a glance where the customer wrote from. */
function SourceDot({ src }: { src: Src }) {
  const I = SRC[src].icon;
  return <span className="absolute -bottom-0.5 -end-0.5 grid size-4 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-text-secondary"><I className="size-2.5" aria-hidden /></span>;
}
export const Person = ({ c, size = "md" }: { c: Convo; size?: "md" | "lg" }) => <span className="relative shrink-0"><Avatar size={size} color={c.color} initials={c.init} style={{ fontSize: 12 }} /><SourceDot src={c.src} /></span>;


/* One conversation row: avatar with the site mark, name, last message, a status chip, and a count when unread. */
export function ConvoRow({ c, on, onPick }: { c: Convo; on: boolean; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} className={cx("flex items-start gap-3 rounded-2xl px-2.5 py-2.5 text-start", on ? "bg-background-secondary-default" : "hover:bg-background-primary-hover")}>
      <Person c={c} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center justify-between gap-2"><b className="truncate text-body-medium text-text-primary">{c.name}</b><span className={cx("shrink-0 text-caption-1-regular", c.unread ? "text-primary" : "text-text-tertiary")}>{c.when}</span></span>
        <span className="flex items-center justify-between gap-2"><span className={cx("truncate text-body-regular", c.unread ? "text-text-primary" : "text-text-secondary")}>{c.last}</span>{c.unread ? <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-caption-1-semibold text-white">{c.unread}</span> : null}</span>
        <span className="flex items-center gap-1.5"><Chip variant="caption" color={c.tagColor}>{c.tag}</Chip><span className="truncate text-caption-1-regular text-text-tertiary">{c.who}</span></span>
      </span>
    </button>
  );
}
/* The list in two groups, like an inbox should: what still needs a reply first. */
export function ConvoList({ on, onPick, site = "all", q = "", tab = "all" }: { on: string; onPick: (id: string) => void; site?: Src | "all"; q?: string; tab?: string }) {
  const list = CONVOS.filter((c) => (tab === "all" || !!c.closed === (tab === "closed")) && (site === "all" || c.src === site) && c.name.toLowerCase().includes(q.trim().toLowerCase()));
  const groups: [string, Convo[]][] = [["Needs reply", list.filter((c) => c.unread)], ["Earlier", list.filter((c) => !c.unread)]].filter(([, r]) => r.length) as [string, Convo[]][];
  return (
    <>
      {!groups.length && <p className="px-2.5 py-3 text-body-regular text-text-secondary">No conversations.</p>}
      {groups.map(([g, rows]) => (
        <div key={g} className="flex flex-col gap-0.5">
          <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-caption-1-medium text-text-tertiary">{g}<span className="font-normal">{rows.length}</span></p>
          {rows.map((c) => <ConvoRow key={c.id} c={c} on={on === c.id} onPick={() => onPick(c.id)} />)}
        </div>
      ))}
    </>
  );
}
const Bubble = ({ mine, children, t, c }: { mine?: boolean; children: React.ReactNode; t: string; c?: Convo }) => (
  <div className={cx("flex max-w-[78%] items-end gap-2", mine ? "ms-auto" : "")}>
    {!mine && c && <Avatar size="xs" color={c.color} initials={c.init[0]} className="mb-5 shrink-0" />}
    <div className={cx("flex flex-col gap-1", mine ? "items-end" : "items-start")}>
      <div className={cx("rounded-2xl px-3.5 py-2.5 text-body-regular", mine ? "rounded-br-md bg-primary text-white" : "rounded-bl-md bg-background-secondary-default text-text-primary")}>{children}</div>
      <span className="flex items-center gap-1 text-caption-1-regular text-text-tertiary">{t}{mine && <RiCheckDoubleLine className="size-3.5 text-primary" aria-hidden />}</span>
    </div>
  </div>
);
const Event = ({ children }: { children: React.ReactNode }) => <p className="flex items-center gap-3 text-caption-1-regular text-text-tertiary before:h-px before:flex-1 before:bg-separator-border after:h-px after:flex-1 after:bg-separator-border">{children}</p>;

const DRAFTS = { Shorter: "Booked for 4pm tomorrow with Tara. Yes, parking is free.", Friendlier: "Lovely, Sabin! You are booked with Tara tomorrow at 4pm. There is free parking behind the studio. See you soon!", "नेपाली": "ठीक छ सबिन! भोलि दिउँसो ४ बजे तारासँग बुक गरियो। स्टुडियो पछाडि निःशुल्क पार्किङ छ।" };
export function Thread({ c }: { c: Convo }) {
  const I = SRC[c.src].icon;
  const first = c.name.split(" ")[0];
  const [text, setText] = useState("");
  const [tone, setTone] = useState<keyof typeof DRAFTS>("Shorter");
  return (
    <section className="flex min-w-0 flex-1 flex-col rounded-[20px] border border-separator-border bg-background-primary-default gap-2 p-2.5">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span className="flex min-w-0 shrink items-center gap-2 overflow-hidden rounded-full bg-background-primary-default py-1 pe-3 ps-1 border border-separator-border"><Person c={c} /><span className="truncate text-body-medium text-text-primary">{c.name}</span><Chip variant="caption" color="lime">Open</Chip><span className="flex shrink-0 items-center gap-1 text-body-regular text-text-secondary"><I className="size-3.5" aria-hidden />{c.src}</span></span>
        <span className="flex shrink-0 items-center gap-0.5"><Button variant="secondary" size="small" leadingIcon={RiCalendarLine}>New booking</Button><Button variant="ghost" size="small" iconOnly leadingIcon={RiShareBoxLine} aria-label="Open customer profile" /><Button variant="ghost" size="small" iconOnly leadingIcon={RiMoreLine} aria-label="More" /></span>
      </div>
      <div className="flex shrink-0 items-center gap-2 rounded-xl bg-background-primary-default px-3 py-2 border border-separator-border">
        <RiSparklingLine className="size-4 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 text-body-regular text-text-secondary"><b className="font-medium text-text-primary">Summary · </b>Wants a 60 min deep tissue tomorrow at 4pm and asks about parking. Tara G. is free then.</p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-1 [&>:first-child]:mt-auto">
        <Event>Today · started from {c.src}</Event>
        <Bubble c={c} t="10:41">Hi! Can I book a 60 min deep tissue tomorrow at 4pm?</Bubble>
        <Event>Assigned to {c.who} · 10:42</Event>
        <Bubble mine t="10:43">Hello {first}, yes. Tara is free at 4pm at Lazimpat. Shall I book it for you?</Bubble>
        <Bubble c={c} t="10:44">Yes please. Also, is there parking?</Bubble>
        <div className="flex w-full max-w-[560px] shrink-0 flex-col gap-1.5 rounded-xl bg-background-primary-default p-2.5 border border-separator-border">
          <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-caption-1-medium text-text-secondary"><span className="grid size-5 place-items-center rounded-md bg-background-secondary-default text-primary"><RiSparklingLine className="size-3.5" aria-hidden /></span>Suggested booking</span><Chip variant="caption" color="lime" className="gap-1"><RiCheckLine className="size-3" aria-hidden />Tara G. is free</Chip></div>
          <div className="flex items-baseline justify-between gap-3"><div className="min-w-0 truncate"><b className="text-body-medium text-text-primary">Deep tissue 60 min</b><span className="text-body-regular text-text-secondary"> · Matches what Sabin asked for</span></div><b className="text-body-medium text-text-primary">NPR 3,500</b></div>
          <div className="grid grid-cols-[1.3fr_1fr_1fr] gap-1.5">
            {([[RiCalendarLine, "When", "Tomorrow 4pm"], [RiMapPinLine, "Where", "Lazimpat"], [RiUserLine, "With", "Tara G."]] as const).map(([Ic, l, v]) => <div key={l} className="flex min-w-0 items-center gap-1.5 rounded-lg bg-background-secondary-default px-2 py-1.5" title={`${l}: ${v}`}><Ic className="size-3.5 shrink-0 text-text-tertiary" aria-hidden /><b className="truncate text-body-medium text-text-primary">{v}</b></div>)}
          </div>
          <div className="flex gap-2"><Button size="small" leadingIcon={RiCheckLine} className="flex-1">Confirm booking</Button><Button variant="secondary" size="small">Change</Button></div>
          <p className="flex items-center gap-1.5 text-caption-1-regular text-text-tertiary"><RiWhatsappLine className="size-3.5" aria-hidden />Sabin gets a confirmation on WhatsApp</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-2.5 rounded-2xl bg-background-primary-default p-3 border border-separator-border">
        {!text && (
          <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-background-secondary-default p-3">
            <p className="flex items-center justify-between text-caption-1-medium text-text-secondary"><span className="flex items-center gap-1.5"><RiSparklingLine className="size-3.5 text-primary" aria-hidden />AI draft · uses the booking above</span><span className="text-text-secondary">Check before sending</span></p>
            <p className="text-body-regular text-text-primary">{DRAFTS[tone]}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="small" onClick={() => setText(DRAFTS[tone])}>Use draft</Button>
              {(["Shorter", "Friendlier", "नेपाली"] as const).map((t) => <button key={t} type="button" onClick={() => setTone(t)} className={cx("rounded-full border px-3 py-1 text-body-regular", tone === t ? "border-primary bg-background-primary-default text-primary" : "border-separator-border bg-background-primary-default text-text-primary hover:bg-background-primary-hover")}>{t}</button>)}
            </div>
          </div>
        )}
        <input aria-label="Reply" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${first} on ${c.src}`} className="border-0 bg-transparent p-0 text-caption-1-regular text-text-primary shadow-none outline-none placeholder:text-text-tertiary" />
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1"><Button variant="ghost" size="small" iconOnly leadingIcon={RiAddLine} aria-label="Attach" className="rounded-full bg-background-secondary-default" /><Button variant="ghost" size="small" leadingIcon={RiFlashlightLine}>Quick replies</Button>{text && <Button variant="ghost" size="small" leadingIcon={RiSparklingLine} onClick={() => setText("")}>New AI draft</Button>}</span>
          <Button size="small" iconOnly leadingIcon={RiSendPlaneFill} aria-label="Send" className="rounded-full" />
        </div>
      </div>
    </section>
  );
}

/* A white card of label/value rows, as in the template's details panel. */
const Card = ({ children }: { children: React.ReactNode }) => <div className="flex flex-col divide-y divide-separator-border rounded-2xl bg-background-primary-default px-3.5 border border-separator-border">{children}</div>;
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex items-center justify-between gap-3 py-2.5"><span className="shrink-0 text-caption-1-regular text-text-primary">{label}</span><span className="min-w-0 truncate rounded-lg bg-background-secondary-default px-2.5 py-1.5 text-body-regular text-text-primary">{children}</span></div>;
export function Side({ c, compact }: { c: Convo; compact?: boolean }) {
  const I = SRC[c.src].icon;
  return (
    <aside className="hidden w-[320px] shrink-0 flex-col overflow-y-auto rounded-[20px] border border-separator-border bg-background-primary-default p-2.5 xl:flex"><div className="flex min-h-full flex-col gap-2">
      <div className="flex flex-col items-center gap-2.5 rounded-2xl bg-background-primary-default px-4 pb-4 pt-5 text-center border border-separator-border">
        <Avatar size="lg" color={c.color} initials={c.init} className="!size-16" />
        <div><b className="block text-body-medium text-text-primary">{c.name}</b><span className="text-body-regular text-text-secondary">Regular customer · 3 chats</span></div>
        <div className="flex gap-1.5">{(Object.keys(SRC) as Src[]).map((s) => { const J = SRC[s].icon; return <span key={s} title={s} className={cx("grid size-9 place-items-center rounded-full", s === c.src ? "bg-primary text-white" : "bg-background-secondary-default text-text-tertiary")}><J className="size-4" aria-hidden /></span>; })}</div>
        <p className="flex items-center gap-1 text-caption-1-regular text-text-tertiary"><I className="size-3" aria-hidden />Came from {c.src} on 12 Dec</p>
        <Button variant="secondary" size="small" leadingIcon={RiUserLine} className="w-full">Open customer profile</Button>
      </div>
      <div className="flex flex-col gap-2 rounded-2xl bg-status-yellow-background p-3.5 text-status-yellow-text">
        <p className="flex items-center justify-between gap-2 text-caption-1-medium"><span className="flex items-center gap-1.5"><RiPushpinLine className="size-3.5" aria-hidden />Private note · staff only</span><button type="button" aria-label="Edit note" className="grid size-6 place-items-center rounded-md hover:bg-black/5"><RiEditLine className="size-3.5" aria-hidden /></button></p>
        <p className="text-body-medium">Allergic to strong oils. Likes a quiet room.</p>
      </div>
      <Card><Field label="Phone">98XXXXXXXX</Field><Field label="Email">sabin@example.com</Field></Card>
      <Card>
        <div className="flex items-center justify-between py-2.5"><span className="flex items-center gap-2 text-body-regular text-text-primary"><RiUserLine className="size-[18px] text-text-secondary" aria-hidden />Handled by</span><span className="flex items-center gap-1 rounded-lg bg-background-secondary-default px-2.5 py-1.5 text-body-regular text-text-primary">{c.who}<RiArrowDownSLine className="size-3.5" aria-hidden /></span></div>
        <div className="flex items-center justify-between gap-3 py-2.5"><span className="flex items-start gap-2"><RiBellLine className="mt-0.5 size-[18px] text-text-secondary" aria-hidden /><span><b className="block text-body-regular font-normal text-text-primary">Notifications</b><span className="text-caption-1-regular text-text-tertiary">Tell me when they reply.</span></span></span><Switch aria-label="Notifications" defaultSelected /></div>
      </Card>
      {!compact && <Card>
        <p className="pt-2.5 text-caption-1-regular text-text-tertiary">Recent bookings</p>
        {[["Deep tissue 60", "2 Dec"], ["Thai massage", "18 Nov"]].map(([a, b]) => <div key={a} className="flex items-center justify-between py-2.5 text-body-regular text-text-primary"><span className="flex items-center gap-2"><RiCalendarLine className="size-4 text-text-tertiary" aria-hidden />{a}</span><span className="text-text-secondary">{b}</span></div>)}
      </Card>}

      <div className="mt-auto"><Button variant="secondary" size="small" leadingIcon={RiCheckDoubleLine} className="w-full">Close conversation</Button></div>
    </div></aside>
  );
}

