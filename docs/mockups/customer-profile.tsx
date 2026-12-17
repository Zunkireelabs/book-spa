// PREVIEW ONLY (docs/mockups). The WHOLE customer profile in the BoardUI medical-profile style (soft panels, white inner rows, icon circles, date pills, footer stat tiles) on the REAL installed BoardUI parts
// (Avatar, Chip, Button, Tabs, Table, SegmentedControl, Textarea, Dropdown, Tooltip). Sample data. Not imported by the app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiAddLine, RiArrowLeftSLine, RiCalendarCheckFill, RiCoinsFill, RiEyeLine, RiFileTextLine, RiGiftFill, RiGiftLine, RiGlobalLine, RiHistoryLine, RiImageLine, RiMailLine, RiMapPinLine, RiMore2Fill, RiPhoneLine, RiReceiptFill, RiRefund2Fill, RiScissors2Fill, RiTicket2Fill, RiUserHeartLine, RiVipCrownFill, RiWalletFill, RiGroupFill } from "@remixicon/react";
import type { ComponentType } from "react";
import { Focusable } from "react-aria-components";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Tab, TabList, TabPanel, Tabs } from "@/components/base/tabs/tabs";
import { Textarea } from "@/components/base/textarea/textarea";
import { Tooltip, TooltipTrigger } from "@/components/base/tooltip/tooltip";
import { cx } from "@/utils/cx";



type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
const npr = (n: number) => `NPR ${n.toLocaleString("en-IN")}`;
const initials = (n: string) => n.split(" ").slice(0, 2).map((p) => p[0]).join("").toUpperCase();

/* BoardUI profile look (medical-profile template): a soft panel, white inner rows, a coloured icon circle, a date pill. */
function Panel({ label, headline, sub, action, children, className }: { label: string; headline?: string; sub?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cx("flex w-full min-w-0 flex-col gap-4 rounded-[20px] bg-background-secondary-default px-2.5 pb-2.5 pt-2.5", className)}>
      <div className="flex items-start justify-between gap-2 px-1.5 pt-1.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-body-medium text-text-secondary">{label}</p>
          {headline && <div className="flex items-baseline gap-1"><p className="text-title-1-medium whitespace-nowrap tabular-nums text-text-primary">{headline}</p>{sub && <span className="text-caption-1-medium text-text-secondary">{sub}</span>}</div>}
        </div>
        {action}
      </div>
      <div className="flex flex-col gap-2.5">{children}</div>
    </section>
  );
}
const Inner = ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={cx("flex items-center gap-3 rounded-2lg bg-background-inner-default p-2.5", className)}>{children}</div>;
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
      <div className="min-w-0 flex-1"><p className="truncate text-body-medium text-text-primary">{v.service}</p><p className="truncate text-body-2-regular text-text-secondary">{v.staff} · {v.time}</p></div>
      <DatePill>{v.date}</DatePill>
      <span className="hidden sm:block"><Chip variant="bold" color={STATUS[v.status]}>{v.status}</Chip></span>
      <span className="hidden md:block"><Chip variant="bold" color={v.tone}>{v.money}</Chip></span>
      <span className="w-[92px] shrink-0 text-end text-body-medium tabular-nums text-text-primary">{npr(v.amount)}</span>
      <RowMenu items={["Open booking", "Collect payment", "Reschedule", "Cancel booking"]} />
    </Inner>
  );
}

/* Stat tile = BoardUI stat-cards "footer" variant. */
function Stat({ icon: I, tone, label, value, caption, warn, action }: { icon: Icon; tone: string; label: string; value: string; caption: string; warn?: boolean; action?: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col rounded-2xl bg-background-secondary-default p-2">
      <div className="p-2"><span className={cx("flex size-10 items-center justify-center rounded-2lg bg-linear-to-b", tone)}><I className="size-5 text-white" aria-hidden /></span></div>
      <div className="flex flex-col gap-0.5 px-2 pb-3.5 pt-2.5"><p className="truncate text-body-medium text-text-secondary">{label}</p><p className={cx("whitespace-nowrap text-title-1-medium tabular-nums", warn ? "text-status-orange-text" : "text-text-primary")}>{value}</p></div>
      <div className="mt-auto flex items-center justify-between gap-2 rounded-2lg bg-background-inner-default py-1.5 pe-1.5 ps-2.5 shadow-card"><p className="truncate text-body-regular text-text-secondary">{caption}</p>{action}</div>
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
  const about = [[RiUserHeartLine, "Usual staff", "Asha Rai (6 of 9 visits)"], [RiGiftLine, "Birthday", "12 Mar"], [RiMapPinLine, "Came from", "Instagram"], [RiGlobalLine, "Language", "Nepali"]] as const;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Inner className="items-start bg-status-yellow-background"><Circle icon={RiHistoryLine} bg="bg-amber-400" /><div><p className="text-body-medium text-text-primary">Note</p><p className="text-body-2-regular text-text-secondary">Prefers Asha. Sensitive skin, patch test before any peel.</p></div></Inner>
        <Panel label="Next visit" headline="Thu 18 Dec" sub="3:00pm" action={<Button variant="secondary" size="small" onClick={() => go("visits")}>All visits</Button>}><VisitRow v={VISITS[0]} /></Panel>
        <Panel label="Recent visits" headline="3" sub="completed" action={<Button variant="secondary" size="small" onClick={() => go("visits")}>All visits</Button>}>{VISITS.slice(1).map((v, i) => <VisitRow key={i} v={v} />)}</Panel>
        <Panel label="Visit activity" headline="9" sub="visits in 52 weeks" action={<SegmentedControl aria-label="Range" selectedKeys={new Set(["w"])}><SegmentedControlItem id="w">Weekly</SegmentedControlItem><SegmentedControlItem id="m">Monthly</SegmentedControlItem><SegmentedControlItem id="y">Yearly</SegmentedControlItem></SegmentedControl>}><Inner className="block p-3"><ActivityGrid /></Inner></Panel>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Panel label="About" action={<Button variant="secondary" size="small">Edit</Button>}>
          {about.map(([I, k, v]) => <div key={k} className="flex items-center justify-between gap-3 rounded-2lg bg-background-inner-default px-2.5 py-2"><span className="flex items-center gap-1.5 whitespace-nowrap text-body-regular text-text-secondary"><I className="size-4" />{k}</span><span className="min-w-0 text-end text-body-medium text-text-primary">{v}</span></div>)}
        </Panel>
        <Panel label="Plans" action={<Button variant="secondary" size="small" onClick={() => go("plans")}>Open plans</Button>}>
          <Inner className="justify-between"><span className="text-body-medium text-text-primary">Facial 5-pack</span><Chip variant="bold" color="lime">3 of 5 left</Chip></Inner>
          <Inner className="justify-between"><span className="text-body-medium text-text-primary">Gift voucher</span><Chip variant="bold" color="gray">NPR 2,000</Chip></Inner>
        </Panel>
        <Panel label="Files" action={<Button variant="secondary" size="small" onClick={() => go("files")}>Open files</Button>}><Inner className="justify-between"><span className="text-body-regular text-text-secondary">Photos and documents</span><span className="text-body-medium text-text-primary">4 · 2</span></Inner></Panel>
      </div>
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
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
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
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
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
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Panel label="Photos" headline="4" sub="photos" action={<Button variant="secondary" size="small" leadingIcon={RiImageLine}>Add photo</Button>}>
        <div className="grid grid-cols-2 gap-2.5">{[0, 1, 2, 3].map((i) => <div key={i} className="aspect-[4/3] rounded-2lg bg-background-inner-default" />)}</div>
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
      <Panel label="Notes · shown on the profile and the booking" action={<Button variant="secondary" size="small">Sent messages</Button>}>
        <div className="flex flex-col gap-3 rounded-2lg bg-background-inner-default p-2.5"><Textarea aria-label="Note" rows={4} placeholder="Add a note about this customer..." defaultValue="Prefers Asha. Sensitive skin, patch test before any peel." /><div className="flex gap-2"><Button variant="secondary" size="small" disabled>Cancel</Button><Button size="small" disabled>Save note</Button></div></div>
      </Panel>
      <Panel label="History" headline="3" sub="changes, newest first">
        {log.map(([d, t, by, I, bg]) => (
          <div key={t} className="relative flex flex-col gap-2 rounded-2lg bg-background-inner-default p-2.5">
            <Circle icon={I} bg={bg} />
            <div className="flex flex-col gap-0.5"><p className="text-body-medium text-text-primary">{t}</p><p className="text-body-2-regular text-text-secondary">{by}</p></div>
            <span className="absolute end-2.5 top-2.5 rounded-md bg-background-secondary-default px-1.5 py-px text-body-medium text-text-secondary">{d}</span>
          </div>))}
      </Panel>
    </div>
  );
}

function Page() {
  const [tab, setTab] = useState("overview");
  const name = "Aarya Pandit";
  return (
    <div className="mx-auto max-w-[1180px] px-8 pb-16 pt-6">
      <p className="text-caption-1-medium text-text-tertiary">PREVIEW · for approval · nothing is wired into the app</p>
      <div className="mt-3 flex items-center justify-between gap-3">
        <Button variant="secondary" size="small" leadingIcon={RiArrowLeftSLine}>Customers</Button>
        <div className="flex items-center gap-2"><Button leadingIcon={RiAddLine}>New booking</Button><Button variant="secondary">Edit</Button><RowMenu items={["Send a message", "View sent messages", "Merge", "Block", "Delete"]} /></div>
      </div>

      <section className="mt-5 flex items-center gap-4 rounded-[20px] bg-background-secondary-default p-5">
        <span className="grid size-[66px] shrink-0 place-items-center overflow-hidden rounded-full bg-avatar-neutral-background text-title-2-medium text-text-secondary">{initials(name)}</span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-title-1-medium text-text-primary">{name}</h1><Chip variant="bold" color="lime">Regular</Chip><Chip variant="bold" color="yellow">★ VIP</Chip></div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-body-regular text-text-secondary"><span className="inline-flex items-center gap-1"><RiPhoneLine className="size-4" />+977 981-110-0102</span><span className="inline-flex items-center gap-1"><RiMailLine className="size-4" />aarya@example.com</span><span>Customer since 21 Nov 2025</span></div>
          <div className="flex gap-1.5"><Chip variant="caption" color="gray">Facial</Chip><Chip variant="caption" color="gray">Online</Chip></div>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat icon={RiCoinsFill} tone="from-orange-400 to-orange-500" label="Owed now" warn value="NPR 1,700" caption="1 visit not fully paid" action={<Button size="small" variant="secondary">Collect</Button>} />
        <Stat icon={RiCalendarCheckFill} tone="from-blue-500 to-blue-600" label="Upcoming" value="NPR 3,200" caption="18 Dec · NPR 1,000 paid" />
        <Stat icon={RiWalletFill} tone="from-emerald-500 to-emerald-600" label="Spent" value="NPR 2,500" caption="Paid, after refunds" />
        <Stat icon={RiGroupFill} tone="from-purple-500 to-purple-600" label="Visits" value="9" caption="Last 3 days ago" />
      </div>

      <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="mt-6">
        <TabList aria-label="Customer sections">
          <Tab id="overview">Overview</Tab><Tab id="visits">Visits</Tab><Tab id="payments">Payments</Tab><Tab id="plans" count={2}>Plans</Tab><Tab id="files">Files</Tab><Tab id="notes">Notes &amp; history</Tab>
        </TabList>
        <TabPanel id="overview" className="pt-4"><Overview go={setTab} /></TabPanel>
        <TabPanel id="visits" className="pt-4"><Visits /></TabPanel>
        <TabPanel id="payments" className="pt-4"><Payments /></TabPanel>
        <TabPanel id="plans" className="pt-4"><Plans /></TabPanel>
        <TabPanel id="files" className="pt-4"><Files /></TabPanel>
        <TabPanel id="notes" className="pt-4"><Notes /></TabPanel>
      </Tabs>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
