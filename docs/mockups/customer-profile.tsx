// PREVIEW ONLY (docs/mockups). The WHOLE customer profile in the BoardUI medical-profile style (soft panels, white inner rows, icon circles, date pills, footer stat tiles) on the REAL installed BoardUI parts
// (Avatar, Chip, Button, Tabs, Table, SegmentedControl, Textarea, Dropdown, Tooltip). Sample data. Not imported by the app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiAddLine, RiPencilLine, RiArrowLeftSLine, RiCalendarCheckFill, RiCoinsFill, RiEyeLine, RiFileTextLine, RiGiftFill, RiGiftLine, RiGlobalLine, RiHistoryLine, RiImageLine, RiMailLine, RiMapPinLine, RiMore2Fill, RiPhoneLine, RiReceiptFill, RiRefund2Fill, RiScissors2Fill, RiTicket2Fill, RiUserHeartLine, RiVipCrownFill, RiWalletFill, RiGroupFill } from "@remixicon/react";
import type { ComponentType } from "react";
import { Focusable } from "react-aria-components";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Tab, TabList, TabPanel, Tabs } from "@/components/base/tabs/tabs";
import { Textarea } from "@/components/base/textarea/textarea";
import { Tooltip, TooltipTrigger } from "@/components/base/tooltip/tooltip";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/base/modal/modal";
import { Select, SelectItem } from "@/components/base/select/select";
import { Input } from "@/components/base/input/input";
import { cx } from "@/utils/cx";
import { AppShellMock } from "./AppShellMock";



type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
const npr = (n: number) => `NPR ${n.toLocaleString("en-IN")}`;
const initials = (n: string) => n.split(" ").slice(0, 2).map((p) => p[0]).join("").toUpperCase();

/* BoardUI profile look (medical-profile template): a soft panel, white inner rows, a coloured icon circle, a date pill. */
function Panel({ label, headline, sub, action, children, className }: { label: string; headline?: string; sub?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cx("flex w-full min-w-0 flex-col gap-2.5 rounded-[20px] border border-border-button-default bg-background-primary-default p-2.5", className)}>
      <div className="flex items-start justify-between gap-2 px-[11px] pt-[3px]">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-body-medium text-text-secondary">{label}</p>
          {headline && <div className="flex items-baseline gap-1"><p className="text-title-1-medium whitespace-nowrap tabular-nums text-text-primary">{headline}</p>{sub && <span className="text-caption-1-medium text-text-secondary">{sub}</span>}</div>}
        </div>
        {action}
      </div>
      <div className="flex flex-1 flex-col gap-2.5">{children}</div>
    </section>
  );
}
const Inner = ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={cx("flex items-center gap-3 rounded-2lg border border-border-button-default bg-background-primary-default p-2.5", className)}>{children}</div>;
const Circle = ({ icon: I, bg }: { icon: Icon; bg: string }) => <span className={cx("flex size-8 shrink-0 items-center justify-center rounded-full", bg)}><I className="size-[18px] text-white" aria-hidden /></span>;
const DatePill = ({ children }: { children: React.ReactNode }) => <span className="shrink-0 whitespace-nowrap rounded-md bg-background-secondary-default px-1.5 py-px text-body-medium text-text-secondary">{children}</span>;
const Empty = ({ children }: { children: React.ReactNode }) => <Inner><p className="text-body-regular text-text-secondary">{children}</p></Inner>;

function RowMenu({ items }: { items: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <DropdownTrigger aria-label="More actions" className={cx("relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-button-default bg-background-primary-default text-foreground-icon-primary shadow-xs hover:bg-background-primary-hover", open && "bg-background-primary-active")}><RiMore2Fill className="size-[18px]" aria-hidden /></DropdownTrigger>
      <DropdownPopover aria-label="More actions" placement="bottom end" className="w-[220px] p-2"><DropdownGroup>{items.map((l) => <DropdownItem key={l} onSelect={() => setOpen(false)} className="px-2 py-1.5"><span className="truncate text-body-medium text-text-primary">{l}</span></DropdownItem>)}</DropdownGroup></DropdownPopover>
    </Dropdown>
  );
}

type Visit = { date: string; time: string; service: string; staff: string; status: "Completed" | "Confirmed" | "Pending" | "Cancelled"; amount: number; money: string; tone: "lime" | "yellow" | "neutral" };
const ROWS: [string, string][] = [["Phone", "+977 981-110-0102"], ["Email", "aarya@example.com"], ["Customer since", "21 Nov 2025"], ["Usual staff", "Asha Rai (6 of 9 visits)"], ["Birthday", "12 Mar"], ["Came from", "Instagram"], ["Language", "Nepali"]];
const VISITS: Visit[] = [
  { date: "18 Dec", time: "3:00pm", service: "Hydra Facial", staff: "Asha Rai", status: "Confirmed", amount: 3200, money: "NPR 1,000 deposit", tone: "neutral" },
  { date: "14 Dec", time: "11:30am", service: "Hydra Facial, Brow Tint", staff: "Asha Rai", status: "Completed", amount: 4200, money: "NPR 1,700 due", tone: "yellow" },
  { date: "02 Dec", time: "2:00pm", service: "Hair Colour", staff: "Sami Rai", status: "Completed", amount: 2500, money: "Paid", tone: "lime" },
  { date: "21 Nov", time: "10:15am", service: "Brow Threading", staff: "Tara Gurung", status: "Cancelled", amount: 300, money: "Refunded", tone: "neutral" },
];
const STATUS = { Completed: "lime", Confirmed: "cyan", Pending: "yellow", Cancelled: "rose" } as const;
const STATUS_BG = { Completed: "bg-emerald-500", Confirmed: "bg-blue-400", Pending: "bg-amber-400", Cancelled: "bg-rose-600" } as const;

function VisitRow({ v }: { v: Visit }) {
  return (
    <Inner className="flex-wrap sm:flex-nowrap">
      <Circle icon={RiScissors2Fill} bg={STATUS_BG[v.status]} />
      <div className="min-w-0 flex-1"><p className="truncate text-body-medium text-text-primary">{v.service}</p><p className="truncate text-body-2-regular text-text-secondary">{v.staff} · {v.date}, {v.time}</p></div>
      <span className="hidden sm:block"><DatePill>{v.date}</DatePill></span>
      <span className="hidden sm:block"><Chip variant="bold" color={STATUS[v.status]}>{v.status}</Chip></span>
      <span className="hidden md:block"><Chip variant="bold" color={v.tone}>{v.money}</Chip></span>
      <span className="shrink-0 text-end sm:w-[92px] text-body-medium tabular-nums text-text-primary">{npr(v.amount)}</span>
      <RowMenu items={["Open booking", "Collect payment", "Reschedule", "Cancel booking"]} />
    </Inner>
  );
}

/* Stat tile = BoardUI stat-cards "footer" variant. */
function Stat({ icon: I, tone, label, value, caption, warn, action }: { icon: Icon; tone: string; label: string; value: string; caption: string; warn?: boolean; action?: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col rounded-2xl border border-border-button-default bg-background-primary-default p-2">
      <div className="p-2"><span className={cx("flex size-10 items-center justify-center rounded-2lg bg-linear-to-b", tone)}><I className="size-5 text-white" aria-hidden /></span></div>
      <div className="flex flex-col gap-0.5 px-2 pb-3.5 pt-2.5"><p className="truncate text-body-medium text-text-secondary">{label}</p><p className={cx("whitespace-nowrap text-title-1-medium tabular-nums", warn ? "text-status-orange-text" : "text-text-primary")}>{value}</p></div>
      <div className="mt-auto flex items-center justify-between gap-2 rounded-2lg border border-border-button-default bg-background-primary-default py-1.5 pe-1.5 ps-2.5"><p className="truncate text-body-regular text-text-secondary">{caption}</p>{action}</div>
    </section>
  );
}

function ActivityGrid() {
  const hot = new Set([12, 60, 61, 130, 250, 251, 300, 330]);
  const cls = ["bg-background-tertiary-default", "bg-accent-100", "bg-accent-300", "bg-accent-500"];
  return <div className="overflow-x-auto"><div className="grid min-w-[560px] grid-flow-col grid-rows-7 gap-[3px]" role="img" aria-label="Visits over 52 weeks">{Array.from({ length: 52 * 7 }, (_, i) => <span key={i} className={cx("aspect-square rounded-[3px]", cls[hot.has(i) ? (i % 3) + 1 : 0])} />)}</div></div>;
}

function MonthPill({ label }: { label: string }) {
  return <div className="flex h-8 min-w-[151px] items-center justify-between gap-1 rounded-2lg border border-border-button-default bg-background-primary-default px-1 py-1 shadow-xs"><RiArrowLeftSLine className="size-4 text-text-secondary" /><span className="flex-1 text-center text-body-medium text-text-primary">{label}</span><RiArrowLeftSLine className="size-4 rotate-180 text-text-secondary" /></div>;
}

function Overview({ go }: { go: (t: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi warn value="NPR 1,700" label="Owed now" action={<button type="button" onClick={() => go("payments")} className="text-body-medium text-primary">Collect</button>} />
        <Kpi value="NPR 3,200" label="Upcoming · 18 Dec" />
        <Kpi value="NPR 2,500" label="Spent, after refunds" />
        <Kpi value="9" label="Visits · last 3 days ago" />
      </div>
      <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2"><VisitsBars /><SpendLine /></div>
      <Panel label="Next visit" headline="Thu 18 Dec" sub="3:00pm" action={<Button variant="secondary" size="small" onClick={() => go("visits")}>All bookings</Button>}><VisitRow v={VISITS[0]} /></Panel>
      <Panel label="Recent visits" headline="3" sub="completed" action={<Button variant="secondary" size="small" onClick={() => go("visits")}>All bookings</Button>}>{VISITS.slice(1).map((v, i) => <VisitRow key={i} v={v} />)}</Panel>
    </div>
  );
}

/* The two soft chart cards from the BoardUI profile: tall rounded bars (visits a month) and a smooth area line (spend). */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function VisitsBars() {
  const n = [0, 1, 0, 1, 0, 0, 1, 0, 2, 0, 2, 2];
  return (
    <Panel label="Visits" headline="9" sub="visits this year" action={<MonthPill label="2026" />}>
      <div className="flex min-h-[200px] flex-1 items-stretch gap-2">
        {n.map((v, i) => (
          <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <div className="flex w-full flex-1 flex-col justify-end overflow-hidden rounded-xl bg-background-tertiary-default"><div className="w-full rounded-xl bg-accent-300" style={{ height: `${(v / 2) * 100}%` }} title={`${MONTHS[i]}: ${v}`} /></div>
            <span className="text-caption-1-regular text-text-tertiary">{MONTHS[i]}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}
function SpendLine() {
  const pts = [0, 0, 900, 900, 1400, 1400, 1700, 2500, 2500, 3100, 4200, 6700];
  const W = 400, H = 200, max = 7000;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * W, H - (v / max) * (H - 12) - 4] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <Panel label="Spent" headline="NPR 6,700" sub="paid, this year" action={<Chip variant="bold" color="lime">+14.8%</Chip>}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="min-h-[200px] w-full flex-1" role="img" aria-label="Spend by month">
        <defs><linearGradient id="spendFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--color-accent-300)" stopOpacity="0.5" /><stop offset="1" stopColor="var(--color-accent-300)" stopOpacity="0" /></linearGradient></defs>
        <path d={`${line} L${W},${H} L0,${H} Z`} fill="url(#spendFill)" />
        <path d={line} fill="none" stroke="var(--color-accent-500)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-caption-1-regular text-text-tertiary"><span>Jan</span><span>Today</span></div>
    </Panel>
  );
}

function Kpi({ label, value, warn, action }: { label: string; value: string; warn?: boolean; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[76px] min-w-0 flex-col justify-between rounded-2xl border border-border-button-default bg-background-primary-default px-3.5 py-3">
      <p className={cx("truncate text-title-2-medium tabular-nums", warn ? "text-status-orange-text" : "text-text-primary")}>{value}</p>
      <div className="flex items-center justify-between gap-2"><p className="truncate text-body-regular text-text-secondary">{label}</p>{action}</div>
    </div>
  );
}

function BookingsTab() {
  return (
    <div className="flex flex-col gap-4">
      <Visits />
      <Panel label="Visit activity" headline="9" sub="visits in 52 weeks" action={<SegmentedControl aria-label="Range" selectedKeys={new Set(["w"])}><SegmentedControlItem id="w">Weekly</SegmentedControlItem><SegmentedControlItem id="m">Monthly</SegmentedControlItem><SegmentedControlItem id="y">Yearly</SegmentedControlItem></SegmentedControl>}><Inner className="block p-3"><ActivityGrid /></Inner></Panel>
    </div>
  );
}

function Visits() {
  const [w, setW] = useState("upcoming");
  const rows = w === "upcoming" ? VISITS.slice(0, 1) : VISITS.slice(1);
  return (
    <Panel label={w === "upcoming" ? "Upcoming" : "Past bookings"} headline={String(rows.length)} sub={rows.length === 1 ? "booking" : "bookings"}
      action={<SegmentedControl aria-label="Visits" selectedKeys={new Set([w])} onSelectionChange={(k) => { const n = [...k][0]; if (n) setW(String(n)); }}><SegmentedControlItem id="upcoming">Upcoming 1</SegmentedControlItem><SegmentedControlItem id="past">Past 3</SegmentedControlItem></SegmentedControl>}>
      {rows.map((v, i) => <VisitRow key={i} v={v} />)}
    </Panel>
  );
}

function Payments() {
  const bills = [["14 Dec", "Hydra Facial, Brow Tint", "Bill BK-20418 · 2 services · Asha Rai", "yellow", "NPR 1,700 still to pay", 4200, "bg-amber-400"], ["02 Dec", "Hair Colour", "Bill BK-20211 · Sami Rai · Tax invoice 0087", "lime", "Paid", 2500, "bg-emerald-500"], ["21 Nov", "Brow Threading", "Bill BK-20033 · Tara Gurung", "neutral", "Refunded NPR 300", 300, "bg-slate-400"]] as const;
  const pays = [["14 Dec", "Deposit", "Hydra Facial · 18 Dec visit · BK-20418", "eSewa", 1000, false], ["02 Dec", "Hair Colour", "2 Dec visit · BK-20211", "Cash", 2500, false], ["21 Nov", "Refund", "Brow Threading · BK-20033", "", 300, true], ["21 Nov", "Brow Threading", "21 Nov visit · BK-20033", "Cash", 300, false]] as const;
  return (
    <div className="grid grid-cols-1 items-stretch gap-4 2xl:grid-cols-2">
      <Panel label="Bills" headline="NPR 1,700" sub="still to pay · 3 bills">
        {bills.map(([d, n, s, c, st, a, bg]) => (
          <Inner key={n} className="flex-wrap">
            <Circle icon={RiReceiptFill} bg={bg} />
            <div className="min-w-0 flex-1 basis-40"><p className="truncate text-body-medium text-text-primary">{n}</p><p className="truncate text-body-2-regular text-text-secondary">{s}</p></div>
            <DatePill>{d}</DatePill>
            <div className="flex w-full items-center gap-2 ps-11">
              <Chip variant="bold" color={c as "lime"}>{st}</Chip><span className="ms-auto text-body-medium tabular-nums text-text-primary">{npr(a)}</span>
              <TooltipTrigger delay={200}><Focusable><Button variant="secondary" iconOnly leadingIcon={RiEyeLine} size="small" aria-label="View bill" /></Focusable><Tooltip size="md">View bill</Tooltip></TooltipTrigger>
              <RowMenu items={["Print A4 page", "Print receipt (80 mm)", "Send by email", "Copy bill link"]} />
            </div>
          </Inner>))}
      </Panel>
      <Panel label="Payments" headline="NPR 2,500" sub="paid, after refunds · 4 entries">
        {pays.map(([d, n, s, m, a, r], i) => (
          <Inner key={i}>
            <Circle icon={r ? RiRefund2Fill : RiWalletFill} bg={r ? "bg-rose-600" : "bg-emerald-500"} />
            <div className="min-w-0 flex-1"><p className="truncate text-body-medium text-text-primary">{n}</p><p className="truncate text-body-2-regular text-text-secondary">{s}</p></div>
            <DatePill>{d}</DatePill>
            <div className="flex w-[104px] shrink-0 flex-col items-end gap-0.5"><span className={cx("text-body-medium tabular-nums", r ? "text-status-rose-text" : "text-text-primary")}>{r ? "− " : ""}{npr(a)}</span>{m && <span className="text-caption-1-regular text-text-tertiary">{m}</span>}</div>
          </Inner>))}
      </Panel>
    </div>
  );
}

function Plans() {
  return (
    <div className="grid grid-cols-1 items-start gap-4">
      <Panel label="Membership" headline="Gold" sub="renews 1 Mar">
        <Inner className="flex-col items-start gap-1"><div className="flex w-full items-center justify-between"><span className="text-body-medium text-text-primary">10% off every service</span><Chip variant="bold" color="lime">Active</Chip></div><p className="text-body-2-regular text-text-secondary">Joined 1 Mar 2025 · NPR 6,000 a year</p></Inner>
      </Panel>
      <Panel label="Packages" headline="1" sub="active">
        <Inner className="flex-col items-stretch gap-2"><div className="flex items-center gap-3"><Circle icon={RiTicket2Fill} bg="bg-blue-400" /><div className="min-w-0 flex-1"><p className="text-body-medium text-text-primary">Facial 5-pack</p><p className="text-body-2-regular text-text-secondary">Hydra Facial · expires 30 Jun</p></div><Chip variant="bold" color="lime">3 of 5 left</Chip></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-background-tertiary-default"><div className="h-full w-[40%] rounded-full bg-accent-500" /></div></Inner>
      </Panel>
      <Panel label="Gift vouchers" headline="NPR 2,000" sub="balance">
        <Inner><Circle icon={RiGiftFill} bg="bg-purple-400" /><div className="min-w-0 flex-1"><p className="text-body-medium text-text-primary">GV-0412</p><p className="text-body-2-regular text-text-secondary">Bought 2 Dec · expires 2 Dec next year</p></div><Chip variant="subtle" color="gray">NPR 2,000</Chip></Inner>
      </Panel>
    </div>
  );
}

function Files() {
  return (
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
      <Panel label="Photos" headline="4" sub="photos" action={<Button variant="secondary" size="small" leadingIcon={RiImageLine}>Add photo</Button>}>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="aspect-square rounded-2lg border border-border-button-default bg-background-secondary-default" />)}</div>
      </Panel>
      <Panel label="Documents" headline="2" sub="documents" action={<Button variant="secondary" size="small" leadingIcon={RiFileTextLine}>Add document</Button>}>
        {[["Consent form.pdf", "2 Dec · 120 KB"], ["Patch test result.jpg", "2 Dec · 840 KB"]].map(([n, m]) => <Inner key={n}><Circle icon={RiFileTextLine} bg="bg-sky-500" /><div className="min-w-0 flex-1"><p className="truncate text-body-medium text-text-primary">{n}</p><p className="text-body-2-regular text-text-secondary">{m}</p></div><RowMenu items={["Open", "Download", "Delete"]} /></Inner>)}
      </Panel>
    </div>
  );
}

function Notes() {
  const log = [["14 Dec", "Phone changed to +977 981-110-0102", "Anita (manager)", RiPhoneLine, "bg-blue-400"], ["02 Dec", "Added tag: VIP", "Asha Rai", RiVipCrownFill, "bg-amber-400"], ["21 Nov", "Customer created", "Online booking", RiGroupFill, "bg-emerald-500"]] as const;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Panel label="Notes · on profile and booking" action={<Button variant="secondary" size="small" className="shrink-0 whitespace-nowrap">Sent messages</Button>}>
        <div className="flex flex-col gap-2 rounded-2lg bg-background-inner-default p-2"><Textarea aria-label="Note" rows={2} placeholder="Add a note about this customer..." defaultValue="Prefers Asha. Sensitive skin, patch test before any peel." /><div className="flex justify-end gap-2"><Button variant="secondary" size="small" disabled>Cancel</Button><Button size="small" disabled>Save note</Button></div></div>
      </Panel>
      <Panel label="History" headline="3" sub="changes, newest first">
        {log.map(([d, t, by, I, bg]) => (
          <div key={t} className="flex items-center gap-3 rounded-2lg border border-border-button-default bg-background-primary-default p-2.5">
            <Circle icon={I} bg={bg} />
            <div className="flex flex-col gap-0.5"><p className="text-body-medium text-text-primary">{t}</p><p className="text-body-2-regular text-text-secondary">{by}</p></div>
            <span className="ms-auto shrink-0 rounded-md bg-background-secondary-default px-1.5 py-px text-body-medium text-text-secondary">{d}</span>
          </div>))}
      </Panel>
    </div>
  );
}

/* Same shape as the app's Edit Customer modal: Details / More Info tabs, Cancel + Save. The only addition is the optional photo at the top of Details. */
function EditCustomerModal({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const [t, setT] = useState("details");
  return (
    <Modal isOpen={open} onOpenChange={setOpen} size="lg">
      <ModalHeader title="Edit Customer" />
      <ModalBody className="flex flex-col gap-4">
        <Tabs selectedKey={t} onSelectionChange={(k) => setT(String(k))}><TabList aria-label="Customer sections"><Tab id="details">Details</Tab><Tab id="more">More Info</Tab></TabList></Tabs>
        {t === "details" ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex items-center gap-4 sm:col-span-2"><div className="relative"><span className="grid size-16 place-items-center rounded-full bg-avatar-neutral-background text-title-2-medium text-text-secondary">AP</span><button type="button" aria-label="Add a photo" className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-text-secondary shadow-xs"><RiAddLine className="size-4" aria-hidden /></button></div><div className="flex flex-col items-start gap-1"><p className="text-body-medium text-text-primary">Photo</p><p className="text-body-2-regular text-text-secondary">Optional. Tap the + to add one. JPG, PNG, WebP or GIF, up to 2 MB.</p></div></div>
            <Input label="Full Name" defaultValue="Aarya Pandit" className="sm:col-span-2" />
            <Input label="Telephone" defaultValue="9851108159" leadingAddon={<span className="text-body-medium text-text-secondary">+977</span>} />
            <Input label="Email" defaultValue="aarya@gmail.com" />
            <Select label="Gender" defaultSelectedKey="Female"><SelectItem id="Male" textValue="Male">Male</SelectItem><SelectItem id="Female" textValue="Female">Female</SelectItem></Select>
            <Select label="Pronouns" defaultSelectedKey="She/Her">{["He/Him", "She/Her", "They/Them", "Prefer not to say"].map((x) => <SelectItem key={x} id={x} textValue={x}>{x}</SelectItem>)}</Select>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><Input label="Client Source" placeholder="e.g. Walk-in, Instagram, Referral" /><Input label="Referred By" /><Input label="Preferred Language" /><Input label="Country" /><Input label="Occupation" /><Input label="Additional Email" /></div>
        )}
      </ModalBody>
      <ModalFooter className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" onClick={() => setOpen(false)}>Save</Button></ModalFooter>
    </Modal>
  );
}

function Page() {
  const [tab, setTab] = useState("overview");
  const [editOpen, setEditOpen] = useState(false);
  const name = "Aarya Pandit";
  return (
    <div className="mx-auto flex max-w-[1600px] flex-col px-8 pb-4 pt-6 lg:h-[calc(100vh-1rem)] lg:overflow-hidden">
      <div className="sticky top-0 z-10 -mx-8 shrink-0 border-b border-separator-border bg-background-primary-default px-8 pb-3">
      <p className="text-caption-1-medium text-text-tertiary">PREVIEW · for approval · nothing is wired into the app · who they are and About on the left, tabs on top of the right</p>
      <div className="mt-3 flex items-center justify-between gap-3">
        <Button variant="ghost" size="small" leadingIcon={RiArrowLeftSLine} className="-ms-3">Customers</Button>
        <div className="ms-auto flex min-w-0 w-fit max-w-full items-center gap-3 rounded-2lg bg-status-yellow-background px-3 py-1.5"><RiHistoryLine className="size-4 shrink-0 text-amber-500" aria-hidden /><p className="min-w-0 truncate text-body-2-regular text-text-secondary"><b className="text-body-medium text-text-primary">Note · </b>Prefers Asha. Sensitive skin, patch test before any peel.</p><Button variant="secondary" size="small" className="shrink-0" onClick={() => setTab("notes")}>Edit note</Button></div>
        <div className="flex items-center gap-2"><Button leadingIcon={RiAddLine}>New booking</Button><RowMenu items={["Send a message", "View sent messages", "Merge", "Block", "Delete"]} /></div>
      </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Left: who they are, About as one list, then the note, so the column is as long as the tab beside it. */}
        <div className="flex flex-col gap-4 lg:min-h-0 lg:overflow-y-auto [&>*]:shrink-0">
          <section className="flex flex-col overflow-hidden rounded-[20px] border border-border-button-default bg-background-primary-default">
            <div className="h-[52px] bg-linear-to-r from-accent-100 to-accent-300" />
            <div className="flex flex-col px-5 pb-5">
              <div className="flex items-start justify-between">
                <div className="relative -mt-9 shrink-0">
                  <span className="grid size-[76px] place-items-center overflow-hidden rounded-full bg-avatar-neutral-background text-title-2-medium text-text-secondary ring-4 ring-background-primary-default">{initials(name)}</span>
                  <button type="button" aria-label="Add a photo (optional)" className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-text-secondary shadow-xs"><RiAddLine className="size-4" aria-hidden /></button>
                </div>
                <Button variant="secondary" size="small" leadingIcon={RiPencilLine} className="mt-3" onClick={() => setEditOpen(true)}>Edit</Button>
              </div>
              <h1 className="mt-2 text-title-2-medium text-text-primary">{name}</h1>
              <div className="mt-1.5 flex flex-wrap gap-1.5"><Chip variant="bold" color="lime">Regular</Chip><Chip variant="bold" color="yellow">★ VIP</Chip><Chip variant="caption" color="gray">Facial</Chip><Chip variant="caption" color="gray">Online</Chip></div>
              <p className="mt-5 text-body-medium text-text-primary">About</p>
              <ul className="mt-1 divide-y divide-separator-border">
              <li key="Phone" className="flex items-center gap-3 py-2.5"><RiPhoneLine className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="text-body-regular text-text-secondary">Phone</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">+977 981-110-0102</span></li>
            <li key="Email" className="flex items-center gap-3 py-2.5"><RiMailLine className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="text-body-regular text-text-secondary">Email</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">aarya@example.com</span></li>
            <li key="Customer since" className="flex items-center gap-3 py-2.5"><RiCalendarCheckFill className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="text-body-regular text-text-secondary">Customer since</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">21 Nov 2025</span></li>
            <li key="Usual staff" className="flex items-center gap-3 py-2.5"><RiUserHeartLine className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="text-body-regular text-text-secondary">Usual staff</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">Asha Rai · 6 of 9 visits</span></li>
            <li key="Birthday" className="flex items-center gap-3 py-2.5"><RiGiftLine className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="text-body-regular text-text-secondary">Birthday</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">12 Mar</span></li>
            <li key="Came from" className="flex items-center gap-3 py-2.5"><RiMapPinLine className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="text-body-regular text-text-secondary">Came from</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">Instagram</span></li>
            <li key="Language" className="flex items-center gap-3 py-2.5"><RiGlobalLine className="size-4 shrink-0 text-text-tertiary" aria-hidden /><span className="text-body-regular text-text-secondary">Language</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">Nepali</span></li>
            </ul>
            </div>
          </section>
          <Panel label="Membership &amp; vouchers" action={<Button variant="secondary" size="small" onClick={() => setTab("payments")}>Manage</Button>}>
            <Inner className="justify-between"><div className="min-w-0"><p className="text-body-medium text-text-primary">Gold member</p><p className="truncate text-body-2-regular text-text-secondary">10% off every service · renews 1 Mar</p></div><Chip variant="bold" color="lime">Active</Chip></Inner>
            <Inner className="flex-col items-stretch gap-2"><div className="flex items-center justify-between gap-2"><div className="min-w-0"><p className="text-body-medium text-text-primary">Facial 5-pack</p><p className="truncate text-body-2-regular text-text-secondary">Expires 30 Jun</p></div><Chip variant="bold" color="lime">3 of 5 left</Chip></div><div className="h-1.5 overflow-hidden rounded-full bg-background-tertiary-default"><div className="h-full w-3/5 rounded-full bg-primary" /></div></Inner>
            <Inner className="justify-between"><div className="min-w-0"><p className="text-body-medium text-text-primary">Gift voucher</p><p className="truncate text-body-2-regular text-text-secondary">GV-0412 · expires 2 Dec next year</p></div><span className="shrink-0 text-body-medium tabular-nums text-text-primary">NPR 2,000</span></Inner>
          </Panel>
        </div>

        <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="min-w-0 lg:min-h-0 lg:overflow-y-auto">
          <TabList aria-label="Customer sections"><Tab id="overview">Overview</Tab><Tab id="visits">Bookings</Tab><Tab id="payments">Payments</Tab><Tab id="files">Files</Tab><Tab id="notes">Notes &amp; history</Tab></TabList>
          <TabPanel id="overview" className="pt-0"><Overview go={setTab} /></TabPanel>
          <TabPanel id="visits" className="pt-0"><BookingsTab /></TabPanel>
          <TabPanel id="payments" className="pt-0"><div className="flex flex-col gap-4"><Payments /><Plans /></div></TabPanel>
          <TabPanel id="files" className="pt-0"><Files /></TabPanel>
          <TabPanel id="notes" className="pt-0"><Notes /></TabPanel>
        </Tabs>
      </div>
      <EditCustomerModal open={editOpen} setOpen={setEditOpen} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<AppShellMock active="Customers"><Page /></AppShellMock>);
