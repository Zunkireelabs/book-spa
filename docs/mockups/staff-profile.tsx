// PREVIEW ONLY (docs/mockups). The staff profile restyled in the BoardUI profile look (cover header, soft panels, white inner rows, icon circles, date pills)
// on the REAL installed BoardUI parts (Avatar, Chip, Button, Tabs, Switch, Dropdown) + recharts for the bars. Sample data. Not imported by the app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiAddLine, RiMailLine, RiMapPinLine, RiArrowLeftSLine, RiCalendarLine, RiCoinsFill, RiMore2Fill, RiPencilLine, RiPhoneLine, RiScissors2Fill, RiTimeFill, RiUserSmileFill, RiWalletFill, RiHistoryLine, RiCalendarCheckFill } from "@remixicon/react";
import type { ComponentType } from "react";
import { Focusable } from "react-aria-components";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { Switch } from "@/components/base/switch/switch";
import { Input } from "@/components/base/input/input";
import { Select, SelectItem } from "@/components/base/select/select";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "@/components/base/drawer/drawer";
import { Textarea } from "@/components/base/textarea/textarea";
import { Tab, TabList, TabPanel, Tabs } from "@/components/base/tabs/tabs";
import { cx } from "@/utils/cx";
import { AppShellMock } from "./AppShellMock";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
const npr = (n: number) => `NPR ${n.toLocaleString("en-IN")}`;

function Panel({ label, headline, sub, action, children, className }: { label: string; headline?: string; sub?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cx("flex h-full w-full min-w-0 flex-col gap-2.5 rounded-[20px] border border-border-button-default bg-background-primary-default p-2.5", className)}>
      <div className={cx("flex justify-between gap-2 px-[11px] pt-[3px]", headline ? "items-start" : "items-center")}>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-body-medium text-text-secondary">{label}</p>
          {headline && <div className="flex items-baseline gap-1"><p className="whitespace-nowrap text-title-1-medium tabular-nums text-text-primary">{headline}</p>{sub && <span className="text-caption-1-medium text-text-secondary">{sub}</span>}</div>}
        </div>
        {action}
      </div>
      <div className="flex flex-1 flex-col gap-2.5">{children}</div>
    </section>
  );
}
const Inner = ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={cx("flex items-center gap-3 rounded-2lg border border-border-button-default bg-background-primary-default p-2.5", className)}>{children}</div>;
const Circle = ({ icon: I, bg }: { icon: Icon; bg: string }) => <span className={cx("flex size-8 shrink-0 items-center justify-center rounded-full", bg)}><I className="size-[18px] text-white" aria-hidden /></span>;
const Pill = ({ children }: { children: React.ReactNode }) => <span className="shrink-0 whitespace-nowrap rounded-md bg-background-secondary-default px-1.5 py-px text-body-medium text-text-secondary">{children}</span>;

function Stat({ icon: I, tone, label, value, caption }: { icon: Icon; tone: string; label: string; value: string; caption: string }) {
  return (
    <section className="flex min-w-0 flex-col rounded-2xl border border-border-button-default bg-background-primary-default p-2">
      <div className="p-2"><span className={cx("flex size-10 items-center justify-center rounded-2lg bg-linear-to-b", tone)}><I className="size-5 text-white" aria-hidden /></span></div>
      <div className="flex flex-col gap-0.5 px-2 pb-3.5 pt-2.5"><p className="truncate text-body-medium text-text-secondary">{label}</p><p className="whitespace-nowrap text-title-1-medium tabular-nums text-text-primary">{value}</p></div>
      <div className="mt-auto rounded-2lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5"><p className="truncate text-body-regular text-text-secondary">{caption}</p></div>
    </section>
  );
}

function Menu({ items }: { items: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <DropdownTrigger aria-label="More" className={cx("relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-button-default bg-background-primary-default text-foreground-icon-primary shadow-xs hover:bg-background-primary-hover", open && "bg-background-primary-active")}><RiMore2Fill className="size-[18px]" aria-hidden /></DropdownTrigger>
      <DropdownPopover aria-label="More" placement="bottom end" className="w-[220px] p-2"><DropdownGroup>{items.map((l) => <DropdownItem key={l} onSelect={() => setOpen(false)} className="px-2 py-1.5"><span className="truncate text-body-medium text-text-primary">{l}</span></DropdownItem>)}</DropdownGroup></DropdownPopover>
    </Dropdown>
  );
}

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, n: [3, 5, 4, 6, 2, 4, 0][i] }));
const MONTH = Array.from({ length: 31 }, (_, i) => ({ label: String(i + 1), n: i < 17 ? [2, 4, 3, 5, 0, 3, 6][i % 7] : 0 }));
/* Editing: one card at a time. Read mode shows values; Edit turns only this card into inputs, with Cancel and Save on the card. */
function EditActions({ editing, setEditing, label = "Edit" }: { editing: boolean; setEditing: (v: boolean) => void; label?: string }) {
  return editing ? (
    <div className="flex items-center gap-2"><Chip variant="subtle" color="amber">Editing</Chip><Button variant="secondary" size="small" onClick={() => setEditing(false)}>Cancel</Button><Button variant="primary" size="small" onClick={() => setEditing(false)}>Save</Button></div>
  ) : <Button variant="secondary" size="small" leadingIcon={RiPencilLine} onClick={() => setEditing(true)}>{label}</Button>;
}
const Field = ({ k, v }: { k: string; v: string }) => <Inner className="justify-between"><span className="text-body-regular text-text-secondary">{k}</span><span className="min-w-0 truncate text-body-medium text-text-primary">{v}</span></Inner>;

const TabHead = ({ title, note, action }: { title: string; note?: string; action?: React.ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-body-medium text-text-primary">{title}</p>{note && <p className="text-body-regular text-text-secondary">{note}</p>}</div>{action}</div>
);

/* ── Today: the day's track, the week's hours, most booked (the four figures are the cards above) ── */
function TodayTab() {
  const top = [["Brow Threading", 10], ["Brow Tint", 4], ["Lash Extensions", 3], ["QC Full Body Wax", 3], ["QC Gel Manicure", 2]] as const;
  const week = [["Mon", 600, false], ["Tue", 600, false], ["Wed", 600, false], ["Thu", 600, true], ["Fri", 600, false], ["Sat", 600, false], ["Sun", 0, false]] as const;
  return (
    <div className="flex flex-col gap-4">
      <Panel label="Today" action={<Button variant="secondary" size="small" leadingIcon={RiCalendarLine}>Open calendar</Button>}>
        <div className="relative h-16 rounded-xl border border-border-button-default" style={{ backgroundImage: "repeating-linear-gradient(90deg,transparent 0,transparent calc(100%/10 - 1px),var(--color-separator-border) calc(100%/10 - 1px),var(--color-separator-border) calc(100%/10))" }}>
          <div className="absolute inset-y-2 left-[22%] w-[17%] rounded-lg bg-primary px-2 py-1 text-white"><p className="truncate text-body-medium">QC Gel Manicure</p><p className="truncate text-caption-1-regular opacity-80">11:20 · 45 min</p></div>
          <div className="absolute inset-y-0 left-[44%] w-px bg-error"><span className="absolute -left-[3px] -top-1 size-2 rounded-full bg-error" /></div>
        </div>
        <div className="flex justify-between text-caption-1-regular tabular-nums text-text-tertiary">{["09:00", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19:00"].map((t) => <span key={t}>{t}</span>)}</div>
        <p className="text-body-regular text-text-secondary"><b className="text-body-medium text-text-primary">0</b> done · <b className="text-body-medium text-text-primary">1</b> to come, next at 11:20am · <b className="text-body-medium text-text-primary">1h 15m</b> free after 12:05</p>
      </Panel>
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <Panel label="This week" headline="60h" sub="of work">
          <div className="flex h-28 items-end gap-2">{week.map(([d, m, today]) => <div key={d} className="flex flex-1 flex-col items-center gap-1.5"><div className={cx("w-full rounded-md", m === 0 ? "h-1.5 border border-dashed border-border-button-default" : today ? "h-20 bg-primary" : "h-20 bg-accent-100")} /><span className={cx("text-caption-1-regular", today ? "text-body-medium text-primary" : "text-text-tertiary")}>{d}</span></div>)}</div>
        </Panel>
        <Panel label="Most booked · December">
          {top.map(([n, c]) => <div key={n} className="flex h-8 items-center gap-3 text-body-regular"><span className="w-36 truncate text-text-primary">{n}</span><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-background-tertiary-default"><span className="block h-full rounded-full bg-accent-300" style={{ width: `${(c / 10) * 100}%` }} /></span><span className="w-6 text-right tabular-nums text-text-secondary">{c}</span></div>)}
        </Panel>
      </div>
    </div>
  );
}

/* ── Edit profile: opens from the profile card (no Profile tab). Everything about the person in one drawer. ── */
function EditProfileDrawer({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const Group = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
    <section className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4"><div><p className="text-body-medium text-text-primary">{title}</p>{hint && <p className="text-body-2-regular text-text-secondary">{hint}</p>}</div>{children}</section>
  );
  return (
    <Drawer isOpen={open} onOpenChange={setOpen} size="lg" placement="end">
      <DrawerHeader title="Edit profile" description="QC Demo Asha · Lazimpat Studio" />
      <DrawerBody className="flex flex-col gap-3">
        <Group title="Basics">
          <div className="flex items-center gap-4"><div className="relative"><span className="grid size-16 place-items-center rounded-full bg-avatar-neutral-background text-title-2-medium text-text-secondary">QA</span><button type="button" aria-label="Add a photo" className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-text-secondary shadow-xs"><RiAddLine className="size-4" aria-hidden /></button></div><div className="flex flex-col items-start gap-1"><p className="text-body-medium text-text-primary">Photo</p><p className="text-body-2-regular text-text-secondary">Optional. Tap the + to add one. JPG, PNG or WebP, up to 2 MB.</p></div></div>
          <SegmentedControl aria-label="Type" className="w-fit" selectedKeys={new Set(["service"])}><SegmentedControlItem id="service">Service staff</SegmentedControlItem><SegmentedControlItem id="support">Support staff</SegmentedControlItem></SegmentedControl>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Full name" defaultValue="QC Demo Asha" className="sm:col-span-2" />
            <Select label="Gender" defaultSelectedKey="Female"><SelectItem id="Male" textValue="Male">Male</SelectItem><SelectItem id="Female" textValue="Female">Female</SelectItem></Select>
            <Select label="Pronouns" placeholder="Select pronouns">{["He/Him", "She/Her", "They/Them"].map((p) => <SelectItem key={p} id={p} textValue={p}>{p}</SelectItem>)}</Select>
            <Select label="Position" defaultSelectedKey="b"><SelectItem id="b" textValue="Beautician">Beautician</SelectItem><SelectItem id="h" textValue="Hair stylist">Hair stylist</SelectItem></Select>
            <Select label="Branch" defaultSelectedKey="laz" hint="Moves through Transfer"><SelectItem id="laz" textValue="Lazimpat Studio">Lazimpat Studio</SelectItem></Select>
          </div>
        </Group>
        <Group title="Contact" hint="Only your team sees this.">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Phone" defaultValue="981-110-0102" leadingAddon={<span className="text-body-medium text-text-secondary">+977</span>} />
            <Input label="Email" type="email" placeholder="name@example.com" />
            <Input label="Address" defaultValue="Lazimpat" /><Input label="City" defaultValue="Kathmandu" />
          </div>
        </Group>
        <Group title="Online profile" hint="Shown to customers on the booking page.">
          <Inner className="justify-between"><div><p className="text-body-medium text-text-primary">Show on online booking</p><p className="text-body-2-regular text-text-secondary">Off: customers can't pick them online.</p></div><Switch size="sm" isSelected aria-label="Show online" /></Inner>
          <Textarea label="Bio" rows={3} defaultValue="Eight years in lash and brow work. Patch tests every new client." />
          <Input label="Experience" defaultValue="8" trailingAddon={<span className="text-body-medium text-text-secondary">years</span>} />
          <Input label="Specialties" defaultValue="Lash lift, Brow lamination" hint="Separate with commas." />
        </Group>
      </DrawerBody>
      <DrawerFooter className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" onClick={() => setOpen(false)}>Save changes</Button></DrawerFooter>
    </Drawer>
  );
}

/* ── Services: filter + search on top, a card per category, tick rows ── */
const CATS: [string, [string, number, number][]][] = [
  ["Brows", [["Brow Threading", 10, 300], ["Brow Tint", 20, 500]]],
  ["Lashes", [["Lash Extensions", 90, 2500]]],
  ["Nails", [["QC Gel Manicure", 45, 1800]]],
  ["Body", [["QC Full Body Wax", 60, 2200], ["QC Bridal Makeup", 120, 6000]]],
];
function ServicesTab() {
  const [ticked, setTicked] = useState<Set<string>>(new Set(CATS.flatMap(([, i]) => i.map((x) => x[0]))));
  const [f, setF] = useState("all");
  const [editing, setEditing] = useState(false);
  const all = CATS.flatMap(([, i]) => i.map((x) => x[0]));
  const toggle = (n: string) => setTicked((p) => { const x = new Set(p); if (x.has(n)) x.delete(n); else x.add(n); return x; });
  return (
    <div className="flex flex-col gap-4">
      <TabHead title="Services" note="What Asha can be booked for. Unticked services won't offer her on the calendar or online."
        action={<div className="flex flex-wrap items-center gap-2"><SegmentedControl aria-label="Filter" selectedKeys={new Set([f])} onSelectionChange={(k) => { const n = [...k][0]; if (n) setF(String(n)); }}><SegmentedControlItem id="all">All {all.length}</SegmentedControlItem><SegmentedControlItem id="on">Ticked {ticked.size}</SegmentedControlItem><SegmentedControlItem id="off">Not ticked {all.length - ticked.size}</SegmentedControlItem></SegmentedControl><EditActions editing={editing} setEditing={setEditing} /></div>} />
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        {CATS.map(([c, items]) => {
          const rows = items.filter((i) => f === "all" || (f === "on") === ticked.has(i[0]));
          if (!rows.length) return null;
          const n = items.filter((i) => ticked.has(i[0])).length;
          return (
            <Panel key={c} label={c} headline={`${n} of ${items.length}`} action={<Checkbox isDisabled={!editing} aria-label={`All ${c}`} isSelected={n === items.length} isIndeterminate={n > 0 && n < items.length} onChange={(v) => setTicked((p) => { const x = new Set(p); items.forEach((i) => (v ? x.add(i[0]) : x.delete(i[0]))); return x; })} />}>
              {rows.map((i) => <Inner key={i[0]}><Checkbox isDisabled={!editing} aria-label={i[0]} isSelected={ticked.has(i[0])} onChange={() => toggle(i[0])} /><span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{i[0]}</span><span className="hidden text-body-regular text-text-secondary sm:block">{i[1]} min</span><Chip variant="subtle" color="gray">{npr(i[2])}</Chip></Inner>)}
            </Panel>
          );
        })}
      </div>
    </div>
  );
}

/* ── Working hours: one card, a row per day with start, end, a break and the on/off switch ── */
function HoursTab() {
  const days: [string, string, string, string, boolean][] = [["Mon", "09:00", "19:00", "13:00–13:30", true], ["Tue", "09:00", "19:00", "13:00–13:30", true], ["Wed", "09:00", "19:00", "13:00–13:30", true], ["Thu", "09:00", "19:00", "13:00–13:30", true], ["Fri", "09:00", "19:00", "13:00–13:30", true], ["Sat", "09:00", "19:00", "", true], ["Sun", "", "", "", false]];
  const [editing, setEditing] = useState(false);
  return (
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Panel label="Weekly hours" headline="60h" sub="a week" action={<div className="flex gap-2">{editing && <Button variant="secondary" size="small">Copy Mon to all</Button>}<EditActions editing={editing} setEditing={setEditing} /></div>}>
        {days.map(([d, a, b, br, on]) => (
          <Inner key={d}>
            <span className="w-10 text-body-medium text-text-primary">{d}</span>
            {on ? <>{editing ? <><Input aria-label={`${d} start`} defaultValue={a} className="w-24" /><span className="text-text-tertiary">–</span><Input aria-label={`${d} end`} defaultValue={b} className="w-24" /></> : <span className="text-body-regular tabular-nums text-text-primary">{a} – {b}</span>}
              {br ? <Chip variant="caption" color="gray">Break {br}</Chip> : <button type="button" className="text-body-regular text-text-secondary hover:text-text-primary">+ Add break</button>}</>
              : <span className="flex-1 text-body-regular text-text-tertiary">Day off</span>}
            <span className="ml-auto"><Switch size="sm" isDisabled={!editing} isSelected={on} aria-label={`${d} working`} /></span>
          </Inner>
        ))}
      </Panel>
      <Panel label="Changed days" headline="1" sub="this month" action={<Button variant="secondary" size="small" leadingIcon={RiAddLine}>Add</Button>}>
        <Inner className="items-start"><Circle icon={RiHistoryLine} bg="bg-amber-400" /><div className="min-w-0 flex-1"><p className="text-body-medium text-text-primary">Sat 20 Dec · 09:00–15:00</p><p className="text-body-2-regular text-text-secondary">Festival, closes early.</p></div></Inner>
        <Inner><Circle icon={RiTimeFill} bg="bg-blue-400" /><p className="flex-1 text-body-regular text-text-secondary">Branch closed 25 Dec</p><Pill>Holiday</Pill></Inner>
      </Panel>
    </div>
  );
}

/* ── Pay: the three rates as figures, this month's earnings broken down ── */
function PayTab() {
  const earn = [["Salary", 25000], ["Service commission", 5646], ["Product commission", 0], ["Tips", 1200]] as const;
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat icon={RiWalletFill} tone="from-emerald-500 to-emerald-600" label="Monthly salary" value={npr(25000)} caption="Fixed" />
        <Stat icon={RiCoinsFill} tone="from-orange-400 to-orange-500" label="Service commission" value="10%" caption="of completed, paid services" />
        <Stat icon={RiCoinsFill} tone="from-blue-500 to-blue-600" label="Product commission" value="5%" caption="of products sold" />
      </div>
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <Panel label="Earned this month" headline={npr(31846)} sub="so far" action={<Button variant="secondary" size="small">Open payroll</Button>}>
          {earn.map(([k, v]) => <Inner key={k} className="justify-between"><span className="text-body-regular text-text-secondary">{k}</span><span className="text-body-medium tabular-nums text-text-primary">{npr(v)}</span></Inner>)}
        </Panel>
        <Panel label="Rates" action={<EditActions editing={editing} setEditing={setEditing} />}>
          {editing ? (
            <Inner className="flex-col items-stretch gap-3"><div className="grid grid-cols-1 gap-3 sm:grid-cols-3"><Input label="Salary" defaultValue="25,000" leadingAddon={<span className="text-body-medium text-text-secondary">NPR</span>} /><Input label="Service %" defaultValue="10" /><Input label="Product %" defaultValue="5" /></div><p className="text-body-2-regular text-text-secondary">Changes apply from the next payroll month.</p></Inner>
          ) : <><Field k="Monthly salary" v="NPR 25,000" /><Field k="Service commission" v="10%" /><Field k="Product commission" v="5%" /></>}
        </Panel>
      </div>
    </div>
  );
}

/* ── History: the month as a strip of coloured days, then the change log with a filter ── */
function HistoryTab() {
  const [f, setF] = useState("all");
  const tone = ["bg-emerald-500", "bg-emerald-500", "bg-amber-400", "bg-emerald-500", "bg-border-button-default", "bg-emerald-500", "bg-rose-500", "bg-emerald-500", "bg-emerald-500", "bg-emerald-500", "bg-sky-400", "bg-emerald-500", "bg-emerald-500", "bg-border-button-default", "bg-emerald-500", "bg-emerald-500", "bg-emerald-500", ...Array(14).fill("bg-background-tertiary-default")];
  const log = [["profile", "Today", "Phone changed to +977 981-110-0102", "Anita (manager)", RiPhoneLine, "bg-blue-400"], ["hours", "16 Dec", "Hours changed: Sat 9–19", "Anita (manager)", RiHistoryLine, "bg-amber-400"], ["profile", "02 Dec", "Added to Lazimpat Studio", "Sami Rai", RiUserSmileFill, "bg-emerald-500"]] as const;
  return (
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
      <Panel label="Attendance · December" headline="92%" sub="on time" action={<Button variant="secondary" size="small">Open attendance</Button>}>
        <Inner className="flex-col items-stretch gap-3">
          <div className="flex flex-wrap gap-1">{tone.map((c, i) => <span key={i} className={cx("h-7 w-7 rounded-md", c)} />)}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption-1-regular text-text-secondary">{[["On time", "bg-emerald-500"], ["Late", "bg-amber-400"], ["Absent", "bg-rose-500"], ["Leave", "bg-sky-400"], ["Day off", "bg-border-button-default"]].map(([l, c]) => <span key={l} className="inline-flex items-center gap-1.5"><span className={cx("size-2.5 rounded-sm", c)} />{l}</span>)}</div>
        </Inner>
      </Panel>
      <Panel label="Changes" headline="3" sub="newest first" action={<SegmentedControl aria-label="Filter" selectedKeys={new Set([f])} onSelectionChange={(k) => { const n = [...k][0]; if (n) setF(String(n)); }}><SegmentedControlItem id="all">All</SegmentedControlItem><SegmentedControlItem id="profile">Profile</SegmentedControlItem><SegmentedControlItem id="hours">Hours</SegmentedControlItem></SegmentedControl>}>
        {log.filter((l) => f === "all" || l[0] === f).map(([, d, t, by, I, bg]) => <Inner key={t} className="items-start"><Circle icon={I} bg={bg} /><div className="min-w-0 flex-1"><p className="text-body-medium text-text-primary">{t}</p><p className="text-body-2-regular text-text-secondary">{by}</p></div><Pill>{d}</Pill></Inner>)}
      </Panel>
    </div>
  );
}

/* Tall rounded bars on a light track, like the template's Steps card. Plain divs (BoardUI has no free bar chart; the app's real chart stays recharts). */
function BarsCard() {
  const [range, setRange] = useState<"Week" | "Month">("Week");
  const data = range === "Week" ? WEEK : MONTH;
  const total = data.reduce((s, d) => s + d.n, 0);
  const max = Math.max(...data.map((d) => d.n), 1);
  return (
    <Panel label="Bookings" headline={String(total)} sub={range === "Week" ? "this week" : "this month"}
      action={<div className="flex items-center gap-1 rounded-lg border border-border-button-default p-0.5 text-body-medium">{(["Week", "Month"] as const).map((r) => <button key={r} type="button" aria-pressed={r === range} onClick={() => setRange(r)} className={cx("rounded-md px-2.5 py-0.5", r === range ? "bg-background-tertiary-default text-text-primary" : "text-text-secondary hover:text-text-primary")}>{r}</button>)}</div>}>
      <div className={cx("flex min-h-[200px] flex-1 items-stretch", range === "Week" ? "gap-2" : "gap-[3px]")}>
        {data.map((d) => (
          <div key={d.label} className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <div className="flex w-full flex-1 flex-col justify-end overflow-hidden rounded-xl bg-background-tertiary-default"><div className="w-full rounded-xl bg-accent-300" style={{ height: `${(d.n / max) * 100}%` }} title={`${d.label}: ${d.n}`} /></div>
            <span className="text-caption-1-regular text-text-tertiary">{range === "Month" && Number(d.label) % 5 !== 1 ? "" : d.label}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

/* Score ring (SVG, not a BoardUI part: the free set has no ring chart installed). */
function Ring({ pct }: { pct: number }) {
  const r = 58, c = 2 * Math.PI * r;
  return (
    <div className="relative mx-auto size-[150px]">
      <svg viewBox="0 0 150 150" className="size-full -rotate-90" aria-hidden><circle cx="75" cy="75" r={r} fill="none" strokeWidth="14" className="stroke-background-tertiary-default" /><circle cx="75" cy="75" r={r} fill="none" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} className="stroke-accent-500" /></svg>
      <span className="absolute inset-0 grid place-items-center text-title-1-medium tabular-nums text-text-primary">{pct}%</span>
    </div>
  );
}
function OnTimeCard() {
  const rows = [["Checked in on time", "11 of 12", "bg-emerald-500"], ["Late by under 10 min", "1", "bg-amber-400"], ["Missed check-in", "0", "bg-rose-500"]];
  return (
    <Panel label="On time" headline="Excellent" action={<Pill>This month</Pill>}>
      <div className="flex flex-1 items-center justify-center"><Ring pct={92} /></div>
      <div className="flex flex-col rounded-2lg border border-border-button-default bg-background-primary-default px-2.5">{rows.map(([k, v, c], i) => <div key={k} className={cx("flex items-center gap-2 py-2.5", i > 0 && "border-t border-separator-border")}><span className={cx("size-3 rounded-sm", c)} /><span className="flex-1 text-body-regular text-text-secondary">{k}</span><span className="text-body-medium tabular-nums text-text-primary">{v}</span></div>)}</div>
    </Panel>
  );
}

function ProfileCard({ onEdit }: { onEdit: () => void }) {
  const rows: [string, string][] = [["Position", "Beautician"], ["Gender", "Female"], ["Branch", "Lazimpat Studio"], ["Phone", "+977 981-110-0102"], ["Email", "—"], ["Experience", "8 years"]];
  return (
    <section className="flex flex-col overflow-hidden rounded-[20px] border border-border-button-default bg-background-primary-default">
      <div className="h-[52px] bg-linear-to-r from-accent-100 to-accent-300" />
      <div className="flex flex-col px-5 pb-5">
        <div className="flex items-start justify-between">
          <div className="relative -mt-9 shrink-0">
            <span className="grid size-[76px] place-items-center overflow-hidden rounded-full bg-avatar-neutral-background text-title-2-medium text-text-secondary ring-4 ring-background-primary-default">QA</span>
            <button type="button" aria-label="Add a photo" className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-text-secondary shadow-xs"><RiAddLine className="size-4" aria-hidden /></button>
          </div>
          <Button variant="secondary" size="small" leadingIcon={RiPencilLine} className="mt-3" onClick={onEdit}>Edit profile</Button>
        </div>
        <h2 className="mt-2 text-title-2-medium text-text-primary">QC Demo Asha</h2>
        <div className="mt-1.5 flex flex-wrap gap-1.5"><Chip variant="bold" color="lime">Shift ended 7:00pm</Chip></div>
        <ul className="mt-4 divide-y divide-separator-border">
          {rows.map(([k, v]) => <li key={k} className="flex items-center gap-3 py-2.5"><span className="text-body-regular text-text-secondary">{k}</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">{v}</span></li>)}
        </ul>
      </div>
    </section>
  );
}

/* Month with a small ring per day: the more bookings, the fuller the ring. */
function MonthCard() {
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  const n = (d: number) => (d > 17 ? 0 : [2, 4, 3, 5, 0, 3, 6][d % 7]);
  const r = 11, c = 2 * Math.PI * r;
  return (
    <Panel label="Busiest days" headline="63" sub="bookings in December">
      <div className="rounded-2lg border border-border-button-default bg-background-primary-default p-3">
        <div className="mb-2 grid grid-cols-7 text-center text-caption-1-regular text-text-tertiary">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}</div>
        <div className="grid grid-cols-7 gap-y-2 text-center">
          {[0, 1, 2].map((i) => <span key={`b${i}`} />)}
          {days.map((d) => (
            <div key={d} className={cx("flex flex-col items-center gap-0.5 rounded-lg py-0.5", d === 17 && "border border-border-button-default")}>
              <span className="text-body-regular text-text-primary">{d}</span>
              <svg viewBox="0 0 28 28" className="size-6 -rotate-90" aria-hidden><circle cx="14" cy="14" r={r} fill="none" strokeWidth="3.5" className="stroke-background-tertiary-default" /><circle cx="14" cy="14" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${(n(d) / 6) * c} ${c}`} className="stroke-accent-500" /></svg>
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}

function TodayCard() {
  const tiles = [["Bookings", "3", "bg-emerald-500"], ["Hours", "9–19", "bg-blue-400"], ["Revenue", "NPR 4,200", "bg-amber-400"]];
  const rows = [["11:20", "QC Gel Manicure", "45 min · Walk-in", "Now", "lime"], ["13:00", "Lash Extensions", "90 min · Tara G.", "Next", "cyan"], ["15:30", "Brow Tint", "20 min · Sami R.", "", ""]] as const;
  return (
    <Panel label="Today" headline="Thu 17 Dec" action={<Button variant="secondary" size="small" leadingIcon={RiCalendarLine}>Calendar</Button>}>
      <div className="grid grid-cols-3 gap-2">{tiles.map(([k, v, c]) => <Inner key={k} className="flex-col items-start gap-0.5"><span className="flex items-center gap-1.5 text-body-regular text-text-secondary"><span className={cx("size-2.5 rounded-sm", c)} />{k}</span><span className="text-body-medium tabular-nums text-text-primary">{v}</span></Inner>)}</div>
      {rows.map(([t, s, m, c, tone]) => <Inner key={t}><Circle icon={RiScissors2Fill} bg="bg-emerald-500" /><div className="min-w-0 flex-1"><p className="truncate text-body-medium text-text-primary">{s}</p><p className="truncate text-body-2-regular text-text-secondary">{m}</p></div>{c && <Chip variant="bold" color={tone as "lime" | "cyan"}>{c}</Chip>}<Pill>{t}</Pill></Inner>)}
    </Panel>
  );
}

function AlertsCard() {
  const items = [["Today", "Next break 13:00–13:30", "Lunch is booked into the calendar, nothing to change.", RiTimeFill, "bg-blue-400"], ["16 Dec", "Hours changed: Sat 9–19", "Updated by Anita (manager).", RiHistoryLine, "bg-amber-400"], ["10 Dec", "Commission set to 10%", "Service commission, set by Sadin (admin).", RiCoinsFill, "bg-orange-400"], ["05 Dec", "Added 2 services", "Lash Extensions and Brow Tint.", RiScissors2Fill, "bg-emerald-500"], ["02 Dec", "Added to Lazimpat Studio", "Joined from the Patan studio.", RiUserSmileFill, "bg-emerald-500"]] as const;
  return (
    <Panel label="Recent changes" headline="5" sub="this month">
      {items.map(([d, t, m, I, bg]) => (
        <Inner key={t} className="items-start">
          <Circle icon={I} bg={bg} />
          <div className="min-w-0 flex-1"><p className="text-body-medium text-text-primary">{t}</p><p className="text-body-2-regular text-text-secondary">{m}</p></div>
          <Pill>{d}</Pill>
        </Inner>))}
    </Panel>
  );
}

/* The earlier staff overview: three stacks, then the four figures. Each card is only as tall as its content. */
/* Equal-height cards: the four figures, then two rows of three, every card in a row the same height. */
function OverviewTab() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 items-stretch gap-4 lg:grid-cols-4">
        <Stat icon={RiCalendarCheckFill} tone="from-blue-500 to-blue-600" label="Bookings this month" value="24" caption="↑ 24 vs last month" />
        <Stat icon={RiWalletFill} tone="from-emerald-500 to-emerald-600" label="Service revenue" value="NPR 56,460" caption="completed and paid" />
        <Stat icon={RiCoinsFill} tone="from-orange-400 to-orange-500" label="Commission" value="NPR 0" caption="Payroll's figure" />
        <Stat icon={RiTimeFill} tone="from-purple-500 to-purple-600" label="On time" value="92%" caption="12 shifts checked" />
      </div>
      <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2"><BarsCard /><OnTimeCard /></div>
      <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2"><TodayCard /><AlertsCard /></div>
    </div>
  );
}

function Page() {
  const [tab, setTab] = useState("overview");
  const [editOpen, setEditOpen] = useState(false);
  return (
    <div className="mx-auto flex max-w-[1600px] flex-col px-8 pb-4 pt-6 lg:h-[calc(100vh-1rem)] lg:overflow-hidden">
      <div className="sticky top-0 z-10 -mx-8 shrink-0 border-b border-separator-border bg-background-primary-default px-8 pb-3">
        <p className="text-caption-1-regular text-text-tertiary">PREVIEW · for approval · nothing is wired into the app · who they are on the left, tabs and figures on the right</p>
        <div className="mt-3 flex items-center justify-between gap-3">
          <Button variant="ghost" size="small" leadingIcon={RiArrowLeftSLine} className="-ms-3">Staff</Button>
          <div className="flex items-center gap-2"><Button variant="secondary" size="small" leadingIcon={RiCalendarLine}>Calendar</Button><Button variant="secondary" size="small" leadingIcon={RiTimeFill}>Attendance</Button><Menu items={["Open roster", "Transfer to branch…", "Deactivate"]} /></div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="flex flex-col gap-4 lg:min-h-0 lg:overflow-y-auto [&>*]:shrink-0"><ProfileCard onEdit={() => setEditOpen(true)} /><MonthCard /></div>
        <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="min-w-0 lg:min-h-0 lg:overflow-y-auto">
          <TabList aria-label="Profile sections"><Tab id="overview">Overview</Tab><Tab id="today">Today</Tab><Tab id="services" count={9}>Services</Tab><Tab id="hours">Working hours</Tab><Tab id="pay">Pay</Tab><Tab id="history">History</Tab></TabList>
          <TabPanel id="overview" className="pt-0"><OverviewTab /></TabPanel>
          <TabPanel id="today" className="pt-0"><TodayTab /></TabPanel>
          <TabPanel id="services" className="pt-0"><ServicesTab /></TabPanel>
          <TabPanel id="hours" className="pt-0"><HoursTab /></TabPanel>
          <TabPanel id="pay" className="pt-0"><PayTab /></TabPanel>
          <TabPanel id="history" className="pt-0"><HistoryTab /></TabPanel>
        </Tabs>
      </div>
      <EditProfileDrawer open={editOpen} setOpen={setEditOpen} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<AppShellMock active="Staff"><Page /></AppShellMock>);
