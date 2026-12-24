// @ts-nocheck
// PREVIEW ONLY (docs/mockups). Platform admin "Find customers": every screen of the zennly-leads tool on the real BoardUI components.
// Businesses are made up; nothing is saved and no search runs. Not imported by the app. The map is Leaflet (CDN), not BoardUI.
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useSearchParams } from "react-router-dom";
import { DndContext, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import {
  RiDashboardLine, RiStore2Line, RiUserAddLine, RiMapPinLine, RiCalculatorLine, RiReceiptLine, RiRepeatLine, RiFileTextLine, RiMailSendLine, RiHome5Line,
  RiSparklingLine, RiSettings3Line, RiSunLine, RiMoonLine, RiPhoneLine, RiWhatsappLine, RiEyeLine, RiPlayLine, RiStopCircleLine, RiAddLine,
  RiSearchLine, RiMapPin2Line, RiArrowRightLine, RiArrowLeftLine, RiMapLine, RiLinksLine, RiListUnordered, RiHistoryLine, RiInstagramLine, RiUploadLine, RiBarChartBoxLine, RiMoreLine, RiArrowRightSLine, RiLogoutBoxRLine, RiInbox2Line,
} from "@remixicon/react";
import { AppSidebar } from "components/application/dashboard/dashboard-sidebar";
import { Breadcrumb, BreadcrumbItem } from "components/base/breadcrumb/breadcrumb";
import { Button } from "components/base/buttons/button";
import { Chip } from "components/base/badges/chip";
import { Avatar } from "components/base/avatar/avatar";
import { Input } from "components/base/input/input";
import { NumberField } from "components/base/number-field/number-field";
import { Checkbox } from "components/base/checkbox/checkbox";
import { Switch } from "components/base/switch/switch";
import { ProgressBar } from "components/base/progress/progress";
import { Select, SelectItem } from "components/base/select/select";
import { Tabs, TabList, Tab } from "components/base/tabs/tabs";
import { SegmentedControl, SegmentedControlItem } from "components/base/segmented-control/segmented-control";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "components/base/drawer/drawer";
import { FileUpload } from "components/base/file-upload/file-upload";
import { Grid, Two, Section } from "pages/platform/components/kit";
import DataTable, { Filter } from "pages/platform/components/DataTable";
import { Tooltip, TooltipTrigger } from "components/base/tooltip/tooltip";
import { Focusable } from "react-aria-components";
import { SettingGroup, SettingRow } from "components/ui/SettingRows";
import BrandMark from "components/ui/BrandMark";

// ---------- made-up data ----------
const STAGES = ["To contact", "Contacted", "Replied", "Demo", "Customer"];
const STATUS = [...STAGES, "Said no"];
const COLOR = { "To contact": "rose", Contacted: "yellow", Replied: "blue", Demo: "purple", Customer: "lime", "Said no": "neutral" };
const NEXT = { "To contact": ["Contacted", "Mark contacted"], Contacted: ["Replied", "Mark replied"], Replied: ["Demo", "Mark demo"], Demo: ["Customer", "Mark customer"] };
// name, lat, lng, how many sample businesses, searched?
const PLACES = [["Thamel", 27.7154, 85.3123, 34, 1], ["Lazimpat", 27.7195, 85.327, 27, 1], ["Koteshwor", 27.678, 85.356, 21, 1], ["Sanepa", 27.6862, 85.3092, 19, 1], ["Baluwatar", 27.729, 85.329, 16, 1], ["Maharajgunj", 27.737, 85.33, 15, 1], ["Patan", 27.6644, 85.3188, 14, 1], ["Bhaktapur", 27.671, 85.4298, 12, 1], ["Kalanki", 27.6935, 85.281, 11, 1], ["Chabahil", 27.7195, 85.35, 10, 1], ["Baneshwor", 27.6915, 85.3436, 8, 1], ["Boudha", 27.7215, 85.362, 7, 1], ["Balaju", 27.7309, 85.2981, 0, 1], ["Swayambhu", 27.7158, 85.291, 0, 1], ["Jawalakhel", 27.6682, 85.3066, 0, 0], ["Pulchowk", 27.6765, 85.3166, 0, 0], ["Imadol", 27.657, 85.345, 0, 0], ["Jorpati", 27.722, 85.3731, 0, 0], ["Kapan", 27.7342, 85.3573, 0, 0], ["Budhanilkantha", 27.7781, 85.3623, 0, 0], ["Kirtipur", 27.6767, 85.2782, 0, 0], ["Thimi", 27.68, 85.387, 0, 0]];
const A = ["Lotus", "Glow", "Royal", "Himal", "Calm", "Urban", "Everest", "Silk", "Lumbini", "Bloom", "Orchid", "Golden"];
const TYPE = [["Salon", "Salon"], ["Spa", "Spa"], ["Salon", "Hair Studio"], ["Gym", "Fitness"], ["Salon", "Beauty Parlour"], ["Yoga", "Yoga"], ["Barbershop", "Barbers"], ["Makeup", "Makeup Studio"], ["Nail", "Nails"]];
const SOFT = { 3: "FitFlow", 9: "Fresha", 17: "Chairlyo", 23: "GymUdaan" };
const rand = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); }; // same data on every load
const place = { ABROAD: [["London", "United Kingdom", 9], ["Manchester", "United Kingdom", 5], ["New York", "United States", 6], ["Toronto", "Canada", 5], ["Mumbai", "India", 6]] };
let seq = 0;
const make = (area, country, lat, lng) => {
  const i = ++seq; const [type, word] = TYPE[i % TYPE.length]; const np = country === "Nepal"; const phone = rand(i, 1) > 0.35;
  const status = !np || ["Kalanki", "Chabahil", "Maharajgunj"].includes(area) || rand(i, 2) < 0.8 ? "To contact" : ["Contacted", "Contacted", "Replied", "Demo", "Said no"][Math.floor(rand(i, 3) * 5)];
  return { id: String(i), name: `${A[i % A.length]} ${word} ${area}`, type, area, country, status, software: SOFT[i % 29] || null,
    phone: !phone ? null : np ? (rand(i, 4) > 0.25 ? `980-0000${String(i).padStart(3, "0")}` : `01-0000${String(i).padStart(3, "0")}`) : `000 0000 ${String(i).padStart(4, "0")}`,
    website: rand(i, 5) > 0.75 ? "example.com" : null, email: rand(i, 6) > 0.93 ? "hello@example.com" : null, rating: (3.9 + rand(i, 7) * 1.1).toFixed(1), reviews: Math.floor(rand(i, 8) ** 3 * 220) + 1,
    lat: lat && lat + (rand(i, 9) - 0.5) * 0.009, lng: lng && lng + (rand(i, 10) - 0.5) * 0.011, notes: status === "To contact" ? [] : [["18 Dec", "WhatsApp", "First message sent."]] };
};
const ROWS = [...PLACES.flatMap(([a, lat, lng, k]) => Array.from({ length: k }, () => make(a, "Nepal", lat, lng))), ...place.ABROAD.flatMap(([a, c, k]) => Array.from({ length: k }, () => make(a, c)))];
[0, 62, 103, 141].forEach((at) => Object.assign(ROWS[at], { name: `Sample Spa Group, ${ROWS[at].area}`, type: "Spa", brand: "Sample Spa Group", status: "Customer", phone: `01-000090${at % 10}`, notes: [["18 Nov", "Import", "Already a Zennly customer."]] }));
const COUNTRIES = ["Nepal", "United Kingdom", "United States", "Canada", "India"];
const RUNS = [["Baluwatar", "14 Dec 2026, 13:52", 6, 84, 3, "Finished"], ["Swayambhu", "14 Dec 2026, 13:50", 6, 41, 0, "Finished"], ["Balaju", "14 Dec 2026, 13:47", 6, 38, 0, "Finished"], ["Sanepa", "14 Dec 2026, 13:14", 5, 77, 9, "Stopped"], ["Kalanki", "14 Dec 2026, 13:11", 2, 12, 1, "Blocked by Google"], ["Boudha", "14 Dec 2026, 13:07", 6, 65, 7, "Finished"]]
  .map(([area, at, searches, seen, added, state], i) => ({ id: String(i), area, at, searches, seen, added, state }));

// ---------- shared ----------
let say = (_text) => {}; // short message at the bottom; App sets it
const contact = (how, r) => say(`Preview: this opens ${how} for ${r.name}.`);
const isMobile = (r) => r.country === "Nepal" && r.phone?.startsWith("98");
const touched = (r) => r.status !== "To contact";
const initials = (s) => s.split(" ").slice(0, 2).map((w) => w[0]).join("");
const AREA = { reached: ["We are here", "#12805C"], partial: ["Talking to some", "#E0A030"], untouched: ["Found, nobody contacted", "#E04B35"], empty: ["Searched, nothing found", "#B9BFBC"], unsearched: ["Not searched yet", "#8E9692"] }; // same colours as the original map
const areasOf = (rows, runs) => PLACES.map(([name, lat, lng, , before]) => {
  const searched = before || runs.some((x) => x.area === name);
  const all = rows.filter((r) => r.area === name); const reached = all.filter(touched).length; const customers = all.filter((r) => r.status === "Customer").length;
  return { id: name, name, lat, lng, found: all.length, reached, customers, state: !all.length ? (searched ? "empty" : "unsearched") : customers ? "reached" : reached ? "partial" : "untouched" };
});
const areaLine = (a) => (a.found ? `${a.reached} of ${a.found} contacted` : AREA[a.state][0]);
const Dot = ({ s }) => <span title={AREA[s][0]} className="size-2.5 shrink-0 rounded-full" style={{ background: AREA[s][1] }} />;
const PlaceRow = ({ a, on, onClick }) => (
  <button type="button" aria-pressed={!!on} onClick={onClick} className={`flex w-full items-center gap-3 rounded-xl p-2 text-start hover:bg-background-secondary-hover ${on ? "bg-background-secondary-default" : ""}`}>
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-background-tertiary-default text-text-secondary"><RiMapPinLine className="size-4" aria-hidden /></span>
    <span className="min-w-0 flex-1"><span className="block truncate text-body-medium text-text-primary">{a.name}</span><span className="block truncate text-caption-1-regular text-text-tertiary">{a.state === "untouched" ? `Found ${a.found}, nobody contacted` : a.found ? `${AREA[a.state][0]} · ${areaLine(a)}` : areaLine(a)}</span></span>
    <Dot s={a.state} />
  </button>
);
const Pick = ({ label, options, value, onChange }) => <Select label={label} className="w-full" selectedKey={value} onSelectionChange={(k) => onChange(String(k))}>{options.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}</Select>;
const Toggle = ({ label, value, options, onChange }) => <SegmentedControl aria-label={label} selectedKeys={[value]} onSelectionChange={(k) => { const v = [...k][0]; if (v) onChange(String(v)); }}>{options.map((o) => <SegmentedControlItem key={o} id={o}>{o}</SegmentedControlItem>)}</SegmentedControl>;
const Status = ({ s }) => <Chip color={COLOR[s]}>{s}</Chip>;
const None = () => <span className="text-text-tertiary">—</span>;
const LastSearch = ({ run }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-status-lime-background px-4 py-3 text-body-regular text-status-lime-text">
    <span className="flex items-center gap-2 text-body-medium"><span className="size-2 rounded-full bg-current" />Last search</span><span>{run.area}</span><span>{run.at}</span><span>{run.searches} searches</span><span>{run.seen} places seen</span>
  </div>
);

// ---------- 1. overview (card for card the original's, on BoardUI) ----------
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const Tip = ({ text, children }) => <TooltipTrigger delay={150}><Focusable>{children}</Focusable><Tooltip size="md">{text}</Tooltip></TooltipTrigger>;
const Kpi = ({ color, label, value, note, share, onClick }) => (
  <button type="button" onClick={onClick} className="flex flex-col rounded-2xl border border-separator-border bg-background-primary-default p-4 text-start hover:border-border-button-hover hover:shadow-spa-resting focus-visible:outline-2 focus-visible:outline-accent-500">
    <span className="flex items-center gap-2 text-body-medium text-text-secondary"><span className="size-2.5 rounded-full" style={{ background: color }} />{label}</span>
    <span className="mt-1 text-[38px] leading-[1.15] font-semibold tracking-tight tabular-nums text-text-primary">{value}</span>
    <span className="text-caption-1-regular text-text-secondary">{note}</span>
    <span className="mt-3 block h-1.5 overflow-hidden rounded-full" style={{ background: "color-mix(in srgb, var(--color-text-tertiary) 22%, transparent)" }}><span className="block h-full rounded-full" style={{ width: `${Math.min(100, share)}%`, background: color }} /></span>
  </button>
);
// A card that shows its chart or the same numbers as a table.
function Flip({ title, note, chart, cols, rows }) {
  const [table, setTable] = useState(false);
  return <Section title={title} note={note} action={<Button size="small" variant="secondary" onClick={() => setTable(!table)}>{table ? "Chart" : "Table"}</Button>}>{table ? <div className="max-h-[360px] overflow-auto"><Grid label={title} cols={cols} rows={rows} num={cols.map((_, i) => i).slice(1)} /></div> : chart}</Section>;
}
// Label, bar, number on one line. parts: [width %, colour].
const BarRow = ({ label, parts, value, note, tip, onClick }) => (
  <Tip text={tip}><button type="button" onClick={onClick} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-start hover:bg-background-secondary-hover">
    <span className="w-24 shrink-0 truncate text-body-regular text-text-primary">{label}</span>
    <span className="flex min-w-0 flex-1 items-center gap-0.5">{parts.map(([w, c], i) => <span key={i} className="h-[18px] min-w-[3px] rounded-[4px]" style={{ width: `${w * 0.76}%`, background: c }} />)}
      <span className="ps-2 text-body-medium whitespace-nowrap tabular-nums text-text-primary">{value}{note && <span className="ps-1.5 text-body-regular text-text-tertiary">{note}</span>}</span></span>
  </button></Tip>
);
const REACHED = "var(--color-accent-500)"; const LEFT = "color-mix(in srgb, var(--color-text-tertiary) 45%, transparent)";
const RAMP = ["color-mix(in srgb, var(--color-accent-500) 60%, white)", "color-mix(in srgb, var(--color-accent-500) 80%, white)", REACHED, "color-mix(in srgb, var(--color-accent-500) 80%, black)", "color-mix(in srgb, var(--color-accent-500) 60%, black)"];
const DAYS = [2, 0, 4, 3, 0, 5, 1, 0, 3, 6, 2, 4, 0, 3].map((c, i) => ({ day: `${11 + i} Dec`, c }));
function Outreach() {
  const top = 10; const peak = DAYS.reduce((a, d) => (d.c > a.c ? d : a)); const times = (c) => `${c} ${c === 1 ? "contact" : "contacts"}`;
  return (
    <Flip title="Outreach, last 14 days" note={`${times(DAYS.reduce((t, d) => t + d.c, 0))} logged`} cols={["Day", "Contacts"]} rows={DAYS.map((d) => [d.day, d.c])} chart={<div className="pt-3">
      <div className="relative ms-7 h-[270px]">
        {[0, 0.5, 1].map((f) => <div key={f} className="absolute inset-x-0 border-t border-separator-border" style={{ bottom: `${f * 100}%` }}><span className="absolute end-full -translate-y-1/2 pe-2 text-caption-1-regular tabular-nums text-text-tertiary">{top * f}</span></div>)}
        <div className="absolute inset-0 flex items-end gap-1.5">{DAYS.map((d) => <Tip key={d.day} text={`${d.day}: ${times(d.c)}`}><span role="img" tabIndex={0} aria-label={`${d.day}: ${times(d.c)}`} className="group flex h-full flex-1 flex-col items-center justify-end">
          {d === peak && <span className="pb-1 text-caption-1-medium text-text-primary">{d.c}</span>}<span className="w-full rounded-t-md bg-accent-500 group-hover:opacity-80" style={{ height: `${(d.c / top) * 100}%` }} /></span></Tip>)}</div>
      </div>
      <div className="ms-7 flex gap-1.5 pt-2">{DAYS.map((d, i) => <span key={d.day} className="relative h-4 flex-1">{i % 3 === 1 && <span className="absolute left-1/2 -translate-x-1/2 text-caption-1-regular whitespace-nowrap text-text-tertiary">{d.day}</span>}</span>)}</div>
    </div>} />
  );
}
function Overview({ last, rows, areas, mark, open, search, leads }) {
  const n = rows.length; const count = (...x) => rows.filter((r) => x.includes(r.status)).length;
  const todo = count("To contact"); const prog = count("Contacted", "Replied", "Demo"); const ours = count("Customer"); const searched = areas.filter((a) => a.state !== "unsearched").length;
  // Contacted includes everyone we reached, also those who said no, like the original.
  const steps = [["Found", n, "All leads"], ["Contacted", n - todo, "In progress"], ["Replied", count("Replied", "Demo", "Customer"), "In progress"], ["Demo", count("Demo", "Customer"), "In progress"], ["Customer", ours, "Ours"]];
  const order = { untouched: 0, unsearched: 1, partial: 2, reached: 3, empty: 4 };
  const next = [...areas].sort((a, b) => order[a.state] - order[b.state] || b.found - a.found).slice(0, 5);
  const call = rows.filter((r) => r.status === "To contact" && r.phone).sort((a, b) => b.reviews - a.reviews).slice(0, 6);
  const byArea = areas.filter((a) => a.found).sort((a, b) => b.found - a.found); const most = byArea[0]?.found || 1;
  const fields = [["Phone", "phone"], ["Website", "website"], ["Email", "email"], ["Map position", "lat"]].map(([label, k]) => ({ label, have: rows.filter((r) => r[k]).length }));
  return (
    <>
      <LastSearch run={last} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi color={RAMP[0]} label="Found" value={n} note={`${searched} of ${areas.length} places searched`} share={pct(searched, areas.length)} onClick={() => leads({ step: "All leads" })} />
        <Kpi color={AREA.untouched[1]} label="To contact" value={todo} note={`${rows.filter((r) => r.status === "To contact" && r.phone).length} have a phone number`} share={pct(todo, n)} onClick={() => leads({ step: "To contact" })} />
        <Kpi color={AREA.partial[1]} label="In progress" value={prog} note={`${count("Replied")} replied · ${count("Demo")} at demo`} share={pct(prog, n)} onClick={() => leads({ step: "In progress" })} />
        <Kpi color={AREA.reached[1]} label="Zennly customers" value={ours} note={`branches, from ${new Set(rows.filter((r) => r.status === "Customer").map((r) => r.brand || r.name)).size} of our businesses`} share={pct(ours, n)} onClick={() => leads({ step: "Ours" })} />
      </div>
      <div className="grid gap-3 xl:grid-cols-[7fr_5fr] [&>*]:min-w-0">
        <Flip title="Pipeline" note="How far the businesses we found have got" cols={["Stage", "Businesses", "% of found", "% of previous"]} rows={steps.map(([l, v], i) => [l, v, `${pct(v, n)}%`, i ? `${pct(v, steps[i - 1][1])}%` : "—"])}
          chart={<div className="space-y-5 py-2">{steps.map(([l, v, step], i) => <BarRow key={l} label={l} parts={[[pct(v, n), RAMP[i]]]} value={v} note={`${pct(v, n)}%`} tip={`${v} of ${n} found${i ? `, ${pct(v, steps[i - 1][1])}% of ${steps[i - 1][0].toLowerCase()}` : ""}`} onClick={() => leads({ step })} />)}</div>} />
        <Section title="Go here next" note="Places nobody has contacted come first. Click one to search it."><div className="-mx-2">{next.map((a) => <PlaceRow key={a.id} a={a} onClick={() => search(a.name)} />)}</div></Section>
        <Section title="Call these first" note="Most reviews first, only those with a phone">
          {call.length ? <div className="-mx-2 overflow-x-auto"><table className="w-full"><thead><tr className="border-b border-separator-border text-caption-1-medium text-text-tertiary">{["Business", "Area", "Reviews", "Actions"].map((h, i) => <th key={h} scope="col" className={`px-2 pb-2 font-medium ${i > 1 ? "text-end" : "text-start"} ${i === 1 || i === 2 ? "max-sm:hidden" : ""}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-separator-border">{call.map((r) => <tr key={r.id} className="hover:bg-background-secondary-hover">
              <td className="px-2 py-2.5"><button type="button" onClick={() => open(r.id)} className="text-start"><span className="block text-body-medium text-text-primary hover:underline">{r.name}</span><span className="block text-caption-1-regular text-text-tertiary">{`${r.type} · ${r.phone}`}</span><span className="block text-caption-1-regular text-text-tertiary sm:hidden">{`${r.area} · ${r.reviews} reviews`}</span></button></td>
              <td className="px-2 text-body-regular text-text-primary max-sm:hidden">{r.area}</td><td className="px-2 text-end max-sm:hidden text-body-regular tabular-nums text-text-primary">{r.reviews}</td>
              <td className="px-2"><span className="flex justify-end gap-2 max-sm:flex-col max-sm:items-end max-sm:py-2">{isMobile(r) && <Button size="small" leadingIcon={RiWhatsappLine} onClick={() => contact("WhatsApp", r)}>Message</Button>}<Button size="small" variant="secondary" onClick={() => mark(r.id, "Contacted")}>Mark contacted</Button></span></td></tr>)}</tbody></table></div>
            : <p className="py-10 text-center text-body-regular text-text-tertiary">No businesses with a phone are waiting. Run a search to find more.</p>}
        </Section>
        <Outreach />
        <Flip title="Coverage by area" note="Contacted against found, most businesses first" cols={["Area", "Found", "Contacted", "% contacted"]} rows={byArea.map((a) => [a.name, a.found, a.reached, `${pct(a.reached, a.found)}%`])}
          chart={<><div className="flex gap-4 text-caption-1-medium text-text-secondary">{[["Contacted", REACHED], ["Not contacted yet", LEFT]].map(([l, c]) => <span key={l} className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: c }} />{l}</span>)}</div>
            <div>{byArea.slice(0, 10).map((a) => <BarRow key={a.id} label={a.name} parts={[...(a.reached ? [[(a.reached / most) * 100, REACHED]] : []), ...(a.found > a.reached ? [[((a.found - a.reached) / most) * 100, LEFT]] : [])]} value={`${a.reached}/${a.found}`} tip={`${a.found} found, ${a.reached} contacted (${pct(a.reached, a.found)}%). Click to open the list.`} onClick={() => leads({ area: a.name })} />)}</div>
            {byArea.length > 10 && <p className="text-caption-1-regular text-text-tertiary">{`+ ${byArea.length - 10} more areas in the table view`}</p>}</>} />
        <Flip title="How complete the list is" note="Share of businesses that have each detail" cols={["Detail", "Have it", "Of"]} rows={fields.map((f) => [f.label, f.have, n])}
          chart={<div className="space-y-5 py-2">{fields.map((f) => <div key={f.label} className="flex items-center gap-3"><span className="w-24 shrink-0 text-body-regular text-text-primary">{f.label}</span><ProgressBar aria-label={f.label} showValueLabel={false} value={pct(f.have, n)} className="flex-1" /><span className="w-10 text-end text-body-medium tabular-nums text-text-primary">{pct(f.have, n)}%</span></div>)}</div>} />
      </div>
    </>
  );
}

// ---------- 2. find places ----------
const SERVE = [["Salon & beauty parlour", ["Salon", "Beauty parlour", "Nail studio"]], ["Spa & wellness", ["Spa"]], ["Barbershop", ["Barbershop"]], ["Gym & fitness", ["Gym", "Yoga studio"]], ["Pilates", ["Pilates studio"]], ["Bridal & makeup", ["Makeup studio", "Makeup artist"]], ["Beauty clinic", ["Beauty clinic"]], ["Tattoo studio", ["Tattoo studio"]], ["Physiotherapy", ["Physiotherapy clinic"]], ["Cleaning services", ["Cleaning service"]]];
const QUICK = { Beauty: ["Salon", "Beauty parlour", "Nail studio", "Spa", "Makeup studio"], Fitness: ["Gym", "Yoga studio", "Pilates studio"], Everything: SERVE.flatMap((s) => s[1]), Clear: [] };
const SPOTS = 6; const savedBy = (run) => (run.kind === "Research" ? 0 : Math.min(run.limit, run.step * 2));
function FindPlaces({ last, areas, at, setAt, run, setRun }) {
  const [show, setShow] = useState("All"); const [q, setQ] = useState(""); const [words, setWords] = useState(["Salon", "Beauty parlour", "Spa"]); const [other, setOther] = useState("");
  const [limit, setLimit] = useState(20); const [watch, setWatch] = useState(true);
  const [picking, setPicking] = useState(false); const [more, setMore] = useState(false); // phone only: place list and extra options open on tap
  const a = areas.find((x) => x.name === at) || areas[0];
  const all = [...words, ...other.split(",").map((w) => w.trim()).filter(Boolean)]; const total = SPOTS * all.length; const busy = run.state === "running";
  const status = useRef(null);
  const start = (kind) => { setRun({ state: "running", step: 0, kind, place: a.name, limit, total: kind === "Google Maps" ? total : 6 }); setTimeout(() => status.current?.scrollIntoView({ behavior: "smooth", block: "center" })); }; // after render: the status card is hidden on phone until a search runs
  const list = areas.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()) && (show === "All" || (show === "Not searched" ? x.state === "unsearched" : show === "Gaps" ? x.found && x.reached < x.found : x.state !== "unsearched")));
  const groups = [["Not searched yet", list.filter((x) => x.state === "unsearched")], ["Searched", list.filter((x) => x.state !== "unsearched")]].filter((g) => g[1].length);
  const STATE = { idle: ["neutral", "Nothing running"], running: ["yellow", "Searching"], stopped: ["neutral", "Stopped"], done: ["lime", "Finished"] }[run.state];
  return (
    <>
      <LastSearch run={last} />
      <div className="grid items-start gap-3 xl:grid-cols-[2fr_3fr] [&>*]:min-w-0">
        <div className={picking ? "" : "max-sm:hidden"}><Section title="Places" note="Pick where to look. The dot shows how much we have reached there.">
          <div className="overflow-x-auto"><Toggle label="Show places" value={show} options={["All", "Not searched", "Gaps", "Searched"]} onChange={setShow} /></div>
          <Input aria-label="Search a place" placeholder="Search a place" leadingIcon={RiSearchLine} value={q} onChange={setQ} />
          <div className="-mx-2 max-h-[300px] space-y-3 overflow-y-auto xl:max-h-[760px]">
            {groups.map(([title, items]) => <div key={title}><p className="px-2 pb-1 text-caption-1-medium text-text-tertiary">{title}</p>{items.map((x) => <PlaceRow key={x.id} a={x} on={x.name === a.name} onClick={() => { setAt(x.name); setPicking(false); }} />)}</div>)}
            {!groups.length && <p className="px-2 py-6 text-center text-body-regular text-text-tertiary">No place matches.</p>}
          </div>
        </Section></div>
        <div className="flex flex-col gap-3">
          <div ref={status} className={run.state === "idle" ? "max-sm:hidden" : ""}><Section title="Search status" note={run.state === "idle" ? "Choose a place and press Start search." : `${run.kind} · ${run.place}`} action={<Chip color={STATE[0]}>{STATE[1]}</Chip>}>
            {run.state === "idle" ? <p className="text-body-regular text-text-tertiary">Progress shows here while a search runs.</p> : <>
              <ProgressBar label={`Search ${Math.min(run.step, run.total)} of ${run.total}`} value={(run.step / run.total) * 100} />
              <div className="flex items-center justify-between gap-3"><p className="text-body-regular text-text-secondary">{run.kind === "Research" ? `${run.step * 5} websites read` : `${run.step * 7} seen · ${savedBy(run)} new saved`}</p>{busy && <Button size="small" variant="secondary" leadingIcon={RiStopCircleLine} onClick={() => setRun((r) => ({ ...r, state: "stopped" }))}>Stop</Button>}</div>
            </>}
          </Section></div>
          <Section title="Find businesses" note="Choose what to look for. New businesses are saved to To contact.">
            <div className="flex items-center gap-x-3 rounded-2xl bg-background-secondary-default p-3"><Dot s={a.state} /><span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3"><span className="text-headline-medium text-text-primary">{a.name}</span><span className="text-body-regular text-text-secondary">{a.found ? `${areaLine(a)} · ${a.customers} ${a.customers === 1 ? "customer" : "customers"}` : areaLine(a)}</span></span><Button className="shrink-0 sm:hidden" size="small" variant="secondary" aria-expanded={picking} onClick={() => setPicking(!picking)}>{picking ? "Close list" : "Change place"}</Button></div>
            <div className="flex flex-wrap items-center gap-2"><span className="text-body-regular text-text-tertiary max-sm:hidden">Quick pick</span>{Object.keys(QUICK).map((k) => <Button key={k} size="small" variant="secondary" onClick={() => setWords(QUICK[k])}>{k}</Button>)}</div>
            <div className="rounded-2xl border border-separator-border max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-2 max-sm:gap-y-3 max-sm:p-3 sm:divide-y sm:divide-separator-border">{SERVE.map(([title, items]) => (
              <div key={title} className="gap-x-3 gap-y-2 px-4 py-3 max-sm:contents sm:grid sm:grid-cols-[2fr_3fr]"><span className="text-body-medium text-text-primary max-sm:hidden">{title}</span>
                <span className="flex-wrap gap-x-5 gap-y-2 max-sm:contents sm:flex">{items.map((w) => <Checkbox key={w} isSelected={words.includes(w)} onChange={(on) => setWords((x) => (on ? [...x, w] : x.filter((y) => y !== w)))}>{w}</Checkbox>)}</span></div>))}</div>
            <Button className="sm:hidden" size="small" variant="ghost" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer options" : "More options"}</Button>
            <div className={`grid grid-cols-2 gap-3 ${more ? "" : "max-sm:hidden"}`}><Input label="Other words" placeholder="threading, facial" hint="Separate with commas" value={other} onChange={setOther} /><NumberField label="Save at most" hint="New businesses, up to 200" minValue={1} maxValue={200} value={limit} onChange={setLimit} /></div>
            <div className={more ? "" : "max-sm:hidden"}><SettingGroup label="Options"><SettingRow title="Show the browser window" hint="Watch the search on the search computer"><Switch aria-label="Show the browser window" isSelected={watch} onChange={setWatch} /></SettingRow></SettingGroup></div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-background-secondary-default p-3">
              <p className="min-w-0 flex-1 basis-56 text-body-regular text-text-secondary">{all.length ? `${SPOTS} spots × ${all.length} words = up to ${total} searches. Stops after ${limit} new businesses.` : "Tick at least one thing to look for."}</p>
              <Button className="max-sm:w-full" leadingIcon={RiPlayLine} disabled={!all.length || busy} onClick={() => start("Google Maps")}>Start search</Button>
            </div>
          </Section>
          <SettingGroup label="More ways to find and check">
            <SettingRow title="Search Instagram and Facebook" hint="Uses the first 4 ticked words and the chosen place. Finds profiles, not phone numbers."><Button size="small" variant="secondary" leadingIcon={RiInstagramLine} disabled={busy || !all.length} onClick={() => start("Instagram and Facebook")}>Search</Button></SettingRow>
            <SettingRow title="Research businesses" hint="Reads 30 public websites and scores how well Zennly fits."><Button size="small" variant="secondary" leadingIcon={RiSearchLine} disabled={busy} onClick={() => start("Research")}>Research 30</Button></SettingRow>
          </SettingGroup>
        </div>
      </div>
    </>
  );
}

// ---------- 3. leads ----------
function Card({ r, open, mark }) {
  const { setNodeRef, listeners, transform, isDragging } = useDraggable({ id: r.id }); const next = NEXT[r.status];
  return (
    <article ref={setNodeRef} {...listeners} style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined} className={`flex flex-col gap-2 rounded-2xl border border-separator-border bg-background-primary-default p-3 shadow-xs ${isDragging ? "relative z-dropdown shadow-spa-elevated" : ""}`}>
      <button type="button" onClick={() => open(r.id)} className="text-start"><span className="line-clamp-2 text-body-medium text-text-primary hover:underline">{r.name}</span><span className="block text-caption-1-regular text-text-tertiary">{`${r.type} · ${r.rating} (${r.reviews})`}</span></button>
      <p className="text-body-regular text-text-secondary">{r.phone || "No phone"}</p>
      <div className="flex flex-wrap gap-2">{isMobile(r) && <Button size="small" variant="secondary" iconOnly leadingIcon={RiWhatsappLine} aria-label={`WhatsApp ${r.name}`} onClick={() => contact("WhatsApp", r)} />}{next && <Button size="small" variant="secondary" onClick={() => mark(r.id, next[0])}>{next[1]}</Button>}</div>
    </article>
  );
}
function Column({ stage, rows, open, mark }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage }); const [show, setShow] = useState(6);
  return (
    <section ref={setNodeRef} aria-label={stage} className={`flex min-w-[210px] flex-1 flex-col gap-2 rounded-2xl p-2 ${isOver ? "bg-background-secondary-hover" : "bg-background-secondary-default"}`}>
      <p className="flex items-center justify-between px-1 pt-1"><Status s={stage} /><span className="text-caption-1-medium text-text-tertiary">{rows.length}</span></p>
      {rows.slice(0, show).map((r) => <Card key={r.id} r={r} open={open} mark={mark} />)}
      {rows.length > show && <Button size="small" variant="ghost" onClick={() => setShow(show + 10)}>{`Show more (${rows.length - show} left)`}</Button>}
      {!rows.length && <p className="py-6 text-center text-caption-1-regular text-text-tertiary">Nobody here</p>}
    </section>
  );
}
const COLS = (() => {
  const c = {
    name: { label: "Business", w: "w-[260px]", sort: (r) => r.name, cell: (r) => <span className="flex items-center gap-2.5"><Avatar size="sm" color="neutral" initials={initials(r.name)} /><Two a={r.name} b={r.type} /></span> },
    area: { label: "Area", sort: (r) => r.area, cell: (r) => r.area }, rating: { label: "Rating", sort: (r) => -r.rating, cell: (r) => r.rating }, reviews: { label: "Reviews", sort: (r) => -r.reviews, cell: (r) => r.reviews },
    phone: { label: "Phone", cell: (r) => r.phone || <None /> }, website: { label: "Website", cell: (r) => r.website || <None /> }, email: { label: "Email", cell: (r) => r.email || <None /> },
    software: { label: "Uses now", cell: (r) => r.software || <None /> }, status: { label: "Status", cell: (r) => <Status s={r.status} /> }, last: { label: "Last contact", cell: (r) => r.notes[0]?.[0] || <None /> },
  };
  return { "Work view": [c.name, c.area, c.rating, c.reviews, c.phone, c.status], "Contact info": [c.name, c.phone, c.email, c.website, c.status], "All fields": [c.name, c.area, c.rating, c.reviews, c.phone, c.email, c.website, c.software, c.last, c.status] };
})();
const rowActions = (r, open) => [...(isMobile(r) ? [{ icon: RiWhatsappLine, label: "WhatsApp", onClick: () => contact("WhatsApp", r) }] : r.phone ? [{ icon: RiPhoneLine, label: "Call", onClick: () => contact("the phone", r) }] : []), { icon: RiEyeLine, label: "Open", onClick: () => open(r.id) }];
function Leads({ rows, open, mark, start }) {
  const [mode, setMode] = useState("Board"); const [step, setStep] = useState(start.step || "All leads"); const [view, setView] = useState("Work view");
  const [q, setQ] = useState(""); const [area, setArea] = useState(start.area || "All areas"); const [type, setType] = useState("All types"); const [phone, setPhone] = useState(false);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }));
  const STEPS = [["All leads", "Found by searches", STATUS], ["To contact", "Nobody has messaged", ["To contact"]], ["In progress", "Contacted, replied, demo", ["Contacted", "Replied", "Demo"]], ["Ours", "Zennly customers", ["Customer"]], ["Said no", "Do not contact again", ["Said no"]]];
  const inStep = STEPS.find((s) => s[0] === step)[2]; const uniq = (k) => [...new Set(rows.map((r) => r[k]))].sort();
  const shown = rows.filter((r) => inStep.includes(r.status) && (area === "All areas" || r.area === area) && (type === "All types" || r.type === type) && (!phone || r.phone) && `${r.name} ${r.phone || ""}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.reviews - a.reviews);
  return (
    <>
      <div role="group" aria-label="Steps" className="grid grid-cols-2 gap-2 md:grid-cols-5">{STEPS.map(([name, hint, s]) => { const on = step === name; return (
        <button key={name} type="button" aria-pressed={on} onClick={() => setStep(name)} className={`rounded-2xl border p-3 text-start ${on ? "border-accent-500 bg-status-lime-background" : "border-separator-border hover:bg-background-secondary-hover"}`}>
          <span className="block text-body-medium text-text-secondary">{name}</span><span className="block text-title-1-medium tabular-nums text-text-primary">{rows.filter((r) => s.includes(r.status)).length}</span><span className="block text-caption-1-regular text-text-tertiary">{hint}</span></button>); })}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Toggle label="How to show the leads" value={mode} options={["Board", "Table"]} onChange={setMode} />
        {mode === "Table" && <Filter label="Columns" options={Object.keys(COLS)} value={view} onChange={setView} />}
        <Input aria-label="Search leads" placeholder="Search name or phone" leadingIcon={RiSearchLine} className="w-full sm:ms-auto sm:w-60" value={q} onChange={setQ} />
        <Filter label="Area" options={["All areas", ...uniq("area")]} value={area} onChange={setArea} /><Filter label="Type" options={["All types", ...uniq("type")]} value={type} onChange={setType} />
        <Checkbox isSelected={phone} onChange={setPhone}>Has phone</Checkbox>
      </div>
      {mode === "Board" ? (
        <DndContext sensors={sensors} onDragEnd={({ active, over }) => over && mark(active.id, over.id)}><div className="flex min-h-[320px] gap-3 overflow-x-auto pb-1">
          {STATUS.filter((s) => inStep.includes(s) && (s !== "Said no" || step === "Said no")).map((s) => <Column key={s} stage={s} rows={shown.filter((r) => r.status === s)} open={open} mark={mark} />)}
        </div></DndContext>
      ) : <DataTable title={step} noun="business" plural="businesses" rows={shown} pageSize={10} onOpen={(r) => open(r.id)} actions={(r) => rowActions(r, open)} cols={COLS[view]} min={view === "All fields" ? "min-w-[1500px]" : "min-w-[1000px]"} />}
    </>
  );
}

// ---------- 4. software lists ----------
function Software({ rows, country, open, names, addSoftware }) {
  const [on, setOn] = useState("Fresha"); const [adding, setAdding] = useState(false); const [f, setF] = useState({ name: "", site: "" });
  const NONE = "No software found"; const of = (s) => rows.filter((r) => (s === NONE ? !r.software : r.software === s));
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[1fr_3fr] [&>*]:min-w-0">
      <Section title="Lists" note={`${rows.filter((r) => r.software).length} of ${rows.length} places in ${country} use software we know.`}>
        <div className="-mx-2">{[...names, NONE].map((s) => <button key={s} type="button" aria-pressed={on === s} onClick={() => setOn(s)} className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-start text-body-medium text-text-primary hover:bg-background-secondary-hover ${on === s ? "bg-background-secondary-default" : ""}`}><span>{s}</span><Chip color={on === s ? "lime" : "neutral"}>{of(s).length}</Chip></button>)}</div>
        <Button variant="secondary" leadingIcon={RiAddLine} onClick={() => setAdding(true)}>Add software</Button>
      </Section>
      <DataTable key={on} title={`${on} · ${country}`} noun="business" plural="businesses" rows={of(on)} search={(r) => `${r.name} ${r.phone || ""} ${r.area}`} onOpen={(r) => open(r.id)} actions={(r) => rowActions(r, open)} min="min-w-[860px]" cols={[COLS["Work view"][0], COLS["Work view"][1], COLS["Work view"][4], COLS["Contact info"][3], COLS["Work view"][5]]} />
      {adding && <Drawer isOpen onOpenChange={(o) => !o && setAdding(false)} aria-label="Add software"><DrawerHeader title="Add software" description="We check the websites we already have and list who uses it." /><DrawerBody className="space-y-3"><Input label="Software name" value={f.name} onChange={(name) => setF({ ...f, name })} /><Input label="Its website address" placeholder="booksy.com" value={f.site} onChange={(site) => setF({ ...f, site })} /></DrawerBody><DrawerFooter><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button disabled={!f.name.trim() || !f.site.trim() || names.some((x) => x.toLowerCase() === f.name.trim().toLowerCase())} onClick={() => { const name = f.name.trim(); addSoftware(name); setOn(name); setAdding(false); setF({ name: "", site: "" }); }}>Find businesses</Button></DrawerFooter></Drawer>}
    </div>
  );
}

// ---------- 5. customers: every branch is a customer of its own, grouped under its business ----------
const brandOf = (r) => r.brand || r.name; const many = (n) => `${n} ${n === 1 ? "branch" : "branches"}`;
// Stands in for the Google Maps lookup: the branches we already have, plus made-up ones elsewhere.
const lookup = (query, region, rows) => {
  const known = Object.values(Object.groupBy(rows.filter((r) => r.brand), brandOf)).find((l) => l[0].brand.toLowerCase().includes(query.toLowerCase()));
  const brand = known ? known[0].brand : query.replace(/\b\w/g, (c) => c.toUpperCase());
  const taken = new Set((known || []).map((r) => r.area)); const valley = PLACES.filter((x) => !taken.has(x[0]) && x[3]).slice(0, 3).map(([area, lat, lng]) => ({ area, lat, lng, city: "Kathmandu valley" }));
  const far = region === "All of Nepal" ? [{ area: "Pokhara", lat: 28.2096, lng: 83.9856, city: "Kaski" }] : [];
  return { brand, branches: [...(known || []).map((r) => ({ area: r.area, city: "Kathmandu valley", phone: r.phone, ours: r.status === "Customer" })), ...[...valley, ...far].map((b, k) => ({ ...b, phone: k === 1 ? null : `01-00008${brand.length % 10}${k}`, ours: false }))] };
};
const Branch = ({ b, children }) => <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2 text-body-medium text-text-primary">{b.area}{children}</span><span className="block text-caption-1-regular text-text-tertiary">{`${b.area}, ${b.city}`}</span></span>;
const Phone = ({ v }) => <span className="shrink-0 text-body-regular whitespace-nowrap tabular-nums text-text-secondary">{v || "No phone"}</span>;
// shortcut: plain commas only, no quoted fields; the real import needs a proper CSV reader.
const readCsv = (text, rows) => {
  const ours = new Set(rows.filter((r) => r.status === "Customer").map((r) => `${brandOf(r)}|${r.area}`.toLowerCase())); const good = []; const skipped = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || (i === 0 && /^\s*business\s*,/i.test(line))) return;
    const [brand, area, phone] = line.split(",").map((x) => x.trim()); const key = `${brand}|${area}`.toLowerCase();
    if (!brand || !area) skipped.push(`Line ${i + 1}: business or branch is missing`); else if (ours.has(key)) skipped.push(`Line ${i + 1}: ${brand}, ${area} is already ours`);
    else { ours.add(key); const x = PLACES.find((y) => y[0].toLowerCase() === area.toLowerCase()); good.push({ brand, area: x?.[0] || area, city: x ? "Kathmandu valley" : "Nepal", phone: phone || null, lat: x?.[1], lng: x?.[2] }); }
  });
  return { good, skipped };
};
const SAMPLE_CSV = "business,branch,phone\nSample Glow Salon,Thamel,01-0000951\nSample Glow Salon,Patan,01-0000952\nSample Fit Gym,Baneshwor,\nSample Spa Group,Thamel,01-0000900\n,Boudha,01-0000953";
function Customers({ rows, mark, open, add }) {
  const [q, setQ] = useState(""); const [region, setRegion] = useState("Kathmandu valley"); const [found, setFound] = useState(null); const [off, setOff] = useState([]); const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(""); const [form, setForm] = useState(null); const [upload, setUpload] = useState(null); const input = useRef(null); const wait = useRef(0);
  useEffect(() => () => clearTimeout(wait.current), []);
  const t = q.trim(); const low = t.toLowerCase();
  const hits = t.length > 1 && !found && !busy ? rows.filter((r) => r.status !== "Customer" && `${r.name} ${r.phone || ""}`.toLowerCase().includes(low)).slice(0, 4) : [];
  const ours = rows.filter((r) => r.status === "Customer"); const groups = Object.entries(Object.groupBy(ours, brandOf)).sort((a, b) => a[0].localeCompare(b[0]));
  const search = (name, where) => { clearTimeout(wait.current); setQ(name); setDone(""); setFound(null); setOff([]); setBusy(true); wait.current = setTimeout(() => { setFound(lookup(name.trim(), where, rows)); setBusy(false); }, 900); };
  const picked = found ? found.branches.filter((b) => !b.ours && !off.includes(b.area)) : [];
  const save = (brand, list) => { add(brand, list); setDone(`${brand}: ${many(list.length)} added as ${list.length === 1 ? "a customer" : "customers"}.`); setFound(null); setQ(""); };
  const setBranch = (k, p) => setForm({ ...form, branches: form.branches.map((b, x) => (x === k ? { ...b, ...p } : b)) });
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[7fr_5fr] [&>*]:min-w-0">
      <Section title="Add a Zennly customer" note="Type the business name. We show every branch with its phone. One click adds them all.">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (t.length > 1) search(t, region); }}>
          <Input ref={input} label="Business name or phone" placeholder="Try: Sample Spa Group" leadingIcon={RiSearchLine} value={q} onChange={(v) => { clearTimeout(wait.current); setBusy(false); setQ(v); setFound(null); setDone(""); }} />
          <div className="flex flex-wrap gap-2"><Filter label="Where to look" options={["Kathmandu valley", "All of Nepal"]} value={region} onChange={(v) => { setRegion(v); if (found) search(t, v); }} /><Button type="submit" leadingIcon={RiSearchLine} disabled={t.length < 2 || busy}>Search Google Maps</Button></div>
        </form>
        {done && <p role="status" className="rounded-2xl bg-status-lime-background px-4 py-3 text-body-medium text-status-lime-text">{done}</p>}
        {hits.length > 0 && <div><p className="text-caption-1-medium text-text-tertiary">Already in your lists</p><ul className="divide-y divide-separator-border">{hits.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-2.5"><span className="min-w-0"><span className="block text-body-medium text-text-primary">{r.name}</span><span className="block text-caption-1-regular text-text-tertiary">{`${r.area} · ${r.phone || "No phone"}`}</span></span><Button size="small" variant="secondary" onClick={() => { mark(r.id, "Customer"); setDone(`${r.name} is now a customer.`); }}>Add</Button></li>)}</ul></div>}
        {busy && <ProgressBar label={`Looking up "${t}" on Google Maps`} isIndeterminate />}
        {found && <div className="rounded-2xl border border-separator-border">
          <p className="flex flex-wrap items-center gap-2 px-4 pt-3 text-headline-medium text-text-primary">{found.brand}<Chip color="lime">{many(found.branches.length)}</Chip></p>
          <p className="px-4 pb-2 text-body-regular text-text-secondary">Untick any place that is not theirs.</p>
          <ul className="divide-y divide-separator-border border-y border-separator-border">{found.branches.map((b) => <li key={b.area} className="flex items-center gap-3 px-4 py-2.5">
            <Checkbox aria-label={`${found.brand}, ${b.area}`} isDisabled={b.ours} isSelected={b.ours || !off.includes(b.area)} onChange={(on) => setOff((x) => (on ? x.filter((y) => y !== b.area) : [...x, b.area]))} />
            <Branch b={b}>{b.ours && <Chip color="lime">Already ours</Chip>}</Branch><Phone v={b.phone} /></li>)}</ul>
          <div className="flex justify-end p-3"><Button disabled={!picked.length} onClick={() => save(found.brand, picked)}>{picked.length ? `Add ${many(picked.length)} as ${picked.length === 1 ? "a customer" : "customers"}` : "Nothing to add"}</Button></div>
        </div>}
        <SettingGroup label="Other ways to add">
          <SettingRow title="Not on Google?" hint="Type the business and its branches yourself."><Button size="small" variant="secondary" leadingIcon={RiAddLine} onClick={() => setForm({ name: "", branches: [{ area: "Thamel", phone: "" }] })}>Add by hand</Button></SettingRow>
          <SettingRow title="Import many at once" hint="A CSV with one branch per line: business, branch, phone."><Button size="small" variant="secondary" leadingIcon={RiUploadLine} onClick={() => setUpload({ good: [], skipped: [] })}>Import</Button></SettingRow>
        </SettingGroup>
      </Section>
      <Section title="Our customers" note={`${ours.length} ${ours.length === 1 ? "customer" : "customers"} from ${groups.length} ${groups.length === 1 ? "business" : "businesses"}. Each branch counts as one.`}>
        {groups.map(([name, list]) => <div key={name} className="rounded-2xl border border-separator-border">
          <div className="flex flex-wrap items-center gap-2 px-4 py-3"><span className="text-body-medium text-text-primary">{name}</span><Chip color="lime">{many(list.length)}</Chip><Button className="ms-auto" size="small" variant="secondary" leadingIcon={RiAddLine} onClick={() => { search(name, region); input.current?.scrollIntoView?.({ block: "center" }); }}>Add branch</Button></div>
          <ul className="divide-y divide-separator-border border-t border-separator-border">{list.map((r) => <li key={r.id}><button type="button" onClick={() => open(r.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-background-secondary-hover"><span className="size-2.5 shrink-0 rounded-full" style={{ background: AREA.reached[1] }} /><Branch b={{ area: r.area, city: r.city || "Kathmandu valley" }} /><Phone v={r.phone} /></button></li>)}</ul>
        </div>)}
        {!groups.length && <p className="text-body-regular text-text-tertiary">No customers here yet.</p>}
      </Section>
      {form && <Drawer isOpen onOpenChange={(o) => !o && setForm(null)} aria-label="Add by hand"><DrawerHeader title="Add by hand" description="Each branch is saved as its own customer." /><DrawerBody className="space-y-3">
        <Input label="Business name" isRequired value={form.name} onChange={(name) => setForm({ ...form, name })} />
        {form.branches.map((b, k) => <div key={k} className="space-y-3 rounded-2xl border border-separator-border p-3"><p className="flex min-h-8 items-center justify-between text-body-medium text-text-primary">{`Branch ${k + 1}`}{form.branches.length > 1 && <Button size="small" variant="ghost" onClick={() => setForm({ ...form, branches: form.branches.filter((_, x) => x !== k) })}>Remove</Button>}</p><Pick label="Area" options={PLACES.map((x) => x[0])} value={b.area} onChange={(area) => setBranch(k, { area })} /><Input label="Phone" type="tel" value={b.phone} onChange={(phone) => setBranch(k, { phone })} /></div>)}
        <Button variant="secondary" leadingIcon={RiAddLine} onClick={() => setForm({ ...form, branches: [...form.branches, { area: PLACES.find((x) => !form.branches.some((b) => b.area === x[0]))?.[0] || "Thamel", phone: "" }] })}>Add another branch</Button>
      </DrawerBody><DrawerFooter><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button disabled={!form.name.trim()} onClick={() => { save(form.name.trim(), form.branches.map((b) => { const x = PLACES.find((y) => y[0] === b.area); return { ...b, phone: b.phone.trim() || null, lat: x[1], lng: x[2] }; })); setForm(null); }}>{`Save ${many(form.branches.length)}`}</Button></DrawerFooter></Drawer>}
      {upload && <Drawer isOpen onOpenChange={(o) => !o && setUpload(null)} aria-label="Import customers"><DrawerHeader title="Import customers" description="One branch per line: business, branch, phone. Lines with the same business are grouped." /><DrawerBody className="space-y-3">
        <FileUpload allowedExtensions={["csv"]} onUploadComplete={(file) => file.text().then((text) => setUpload(readCsv(text, rows)))} />
        <Button variant="secondary" onClick={() => setUpload(readCsv(SAMPLE_CSV, rows))}>Try a sample file</Button>
        {upload.good.length > 0 && <Box title={`Ready to add: ${many(upload.good.length)}`}><ul className="divide-y divide-separator-border">{upload.good.map((b, k) => <li key={k} className="flex items-center gap-3 py-2"><Two a={b.brand} b={b.area} /><span className="ms-auto"><Phone v={b.phone} /></span></li>)}</ul></Box>}
        {upload.skipped.length > 0 && <Box title={`Skipped: ${upload.skipped.length}`}>{upload.skipped.map((t) => <p key={t} className="py-1 text-body-regular text-text-secondary">{t}</p>)}</Box>}
      </DrawerBody><DrawerFooter><Button variant="secondary" onClick={() => setUpload(null)}>Cancel</Button><Button disabled={!upload.good.length} onClick={() => { Object.entries(Object.groupBy(upload.good, (b) => b.brand)).forEach(([brand, list]) => add(brand, list)); setDone(`${many(upload.good.length)} imported as ${upload.good.length === 1 ? "a customer" : "customers"}.`); setUpload(null); }}>{upload.good.length ? `Add ${many(upload.good.length)}` : "Nothing to add yet"}</Button></DrawerFooter></Drawer>}
    </div>
  );
}

// ---------- 6. runs ----------
const Runs = ({ runs }) => <><LastSearch run={runs[0]} /><DataTable title="Every search that has been run" noun="search" plural="searches" rows={runs} pageSize={10} min="min-w-[820px]" cols={[{ label: "Place", w: "w-[200px]", sort: (r) => r.area, cell: (r) => r.area }, { label: "When", cell: (r) => r.at }, { label: "Searches", cell: (r) => r.searches }, { label: "Places seen", sort: (r) => r.seen, cell: (r) => r.seen }, { label: "New saved", sort: (r) => r.added, cell: (r) => r.added }, { label: "Result", cell: (r) => <Chip color={{ Finished: "lime", Stopped: "neutral" }[r.state] || "rose"}>{r.state}</Chip> }]} /></>;

// ---------- the map, a full page of its own ----------
const float = "rounded-2xl border border-separator-border bg-background-primary-default shadow-spa-elevated";
function MapPage({ rows, areas, open, back }) {
  const el = useRef(null); const map = useRef(null); const layers = useRef({}); const openRef = useRef(open); openRef.current = open;
  const [q, setQ] = useState(""); const [show, setShow] = useState("All"); const [tiles, setTiles] = useState("Map"); const [near, setNear] = useState(false);
  useEffect(() => {
    const L = window.L; if (!L) return undefined;
    const m = L.map(el.current, { zoomControl: false, preferCanvas: true, zoomSnap: 0.5 }).setView([27.703, window.innerWidth > 800 ? 85.315 : 85.33], 13); L.control.zoom({ position: "bottomright" }).addTo(m);
    const esri = (p, a) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${p}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, attribution: a });
    layers.current = { Map: esri("World_Street_Map", "Tiles © Esri"), Satellite: esri("World_Imagery", "Imagery © Esri, Maxar"), data: L.layerGroup().addTo(m) };
    m.on("zoomend", () => setNear(m.getZoom() >= 14)); map.current = m; return () => m.remove();
  }, []);
  useEffect(() => { const { Map: a, Satellite: b } = layers.current; if (!a) return; map.current.removeLayer(tiles === "Map" ? b : a); (tiles === "Map" ? a : b).addTo(map.current); }, [tiles]);
  useEffect(() => {
    const L = window.L; const g = layers.current.data; if (!g) return; g.clearLayers();
    areas.filter((a) => show === "All" || (show === "Where we are") === ["reached", "partial"].includes(a.state)).forEach((a) => {
      const c = AREA[a.state][1]; const label = document.createElement("span"); label.textContent = `${a.name}: ${areaLine(a)}`;
      // Names stay on for places with businesses once there is room; the rest show on hover, so labels never pile up.
      L.circle([a.lat, a.lng], { radius: 480, color: c, weight: 2, dashArray: a.found ? null : "6 6", fillColor: c, fillOpacity: near ? 0.08 : 0.25 }).bindTooltip(label, { permanent: near && a.found > 0, direction: near ? "top" : "auto" }).on("click", () => map.current.flyTo([a.lat, a.lng], 15.5, { duration: 0.8 })).addTo(g);
    });
    // Our own branches show at every zoom in "Where we are"; other businesses only once you are close.
    rows.filter((r) => r.lat && (near || (show === "Where we are" && r.status === "Customer")) && (show === "All" || (show === "Where we are") === touched(r))).forEach((r) => {
      const label = document.createElement("span"); label.textContent = `${r.name} · ${r.status}`;
      L.circleMarker([r.lat, r.lng], { radius: r.status === "Customer" ? 9 : 7, weight: 2, color: "#fff", fillOpacity: 1, fillColor: r.status === "To contact" ? AREA.untouched[1] : r.status === "Customer" ? AREA.reached[1] : r.status === "Said no" ? AREA.unsearched[1] : AREA.partial[1] }).bindTooltip(label).on("click", () => openRef.current(r.id)).addTo(g);
    });
  }, [rows, areas, show, near]);
  const mine = Object.entries(Object.groupBy(rows.filter((r) => r.status === "Customer" && `${brandOf(r)} ${r.area}`.toLowerCase().includes(q.trim().toLowerCase())), brandOf)).sort((a, b) => a[0].localeCompare(b[0])); const branches = mine.flatMap((g) => g[1]);
  const goTo = (r) => (r.lat ? map.current?.flyTo([r.lat, r.lng], 16, { duration: 0.8 }) : say("No map position for this branch yet."));
  const order = [...areas].sort((a, b) => b.found - b.reached - (a.found - a.reached)).filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background-secondary-default">
      <div ref={el} role="region" aria-label="Coverage map" className="absolute inset-0 z-0" />
      <div className={`absolute inset-x-3 top-3 z-sticky-filter flex max-h-[42%] flex-col gap-3 p-3 sm:right-auto sm:bottom-3 sm:max-h-none sm:w-[340px] ${float}`}>
        <div className="flex items-center gap-2"><Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowLeftLine} aria-label="Back to Find customers" onClick={back} /><h1 className="text-headline-medium text-text-primary">Coverage map</h1><span className="ms-auto"><Chip color="yellow">Sample data</Chip></span></div>
        <Input aria-label="Search an area or customer" placeholder={show === "Where we are" ? "Search a customer or area" : "Search an area"} leadingIcon={RiSearchLine} value={q} onChange={setQ} />
        <p className="text-caption-1-regular text-text-secondary">{`${rows.filter((r) => r.lat).length} businesses mapped · ${rows.filter(touched).length} reached · ${areas.filter((a) => a.state !== "unsearched").length} of ${areas.length} places searched`}</p>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto">{show === "Where we are" ? <>
          <p className="px-2 pb-1 text-caption-1-medium text-text-tertiary">{`Our customers: ${many(branches.length)} from ${mine.length} ${mine.length === 1 ? "business" : "businesses"}`}</p>
          {mine.map(([name, list]) => <div key={name} className="pb-2"><p className="flex items-center gap-2 px-2 py-1.5 text-body-medium text-text-primary">{name}<Chip color="lime">{many(list.length)}</Chip></p>{list.map((r) => <button key={r.id} type="button" onClick={() => goTo(r)} className="flex w-full items-center gap-3 rounded-xl p-2 text-start hover:bg-background-secondary-hover"><Dot s="reached" /><Branch b={{ area: r.area, city: r.city || "Kathmandu valley" }} /><Phone v={r.phone} /></button>)}</div>)}
          {!mine.length && <p className="px-2 py-6 text-center text-body-regular text-text-tertiary">No branch matches.</p>}
        </> : <><p className="px-2 pb-1 text-caption-1-medium text-text-tertiary">Go here next</p>{order.map((a) => <PlaceRow key={a.id} a={a} onClick={() => map.current?.flyTo([a.lat, a.lng], 15.5, { duration: 0.8 })} />)}</>}</div>
      </div>
      <div className={`absolute bottom-20 left-3 z-sticky-filter p-1 sm:top-3 sm:bottom-auto sm:left-[calc(50%+176px)] sm:-translate-x-1/2 ${float}`}><Toggle label="Show" value={show} options={["All", "Where we are", "Where we are not"]} onChange={setShow} /></div>
      <div className={`absolute bottom-6 left-3 z-sticky-filter p-1 sm:top-3 sm:right-3 sm:bottom-auto sm:left-auto ${float}`}><Toggle label="Map type" value={tiles} options={["Map", "Satellite"]} onChange={setTiles} /></div>
      {!near && <p className={`pointer-events-none absolute bottom-6 left-[calc(50%+176px)] z-sticky-filter hidden -translate-x-1/2 px-4 py-2 text-body-regular text-text-secondary sm:block ${float}`}>Click an area to see each business</p>}
      <ul className={`absolute right-14 bottom-6 z-sticky-filter hidden space-y-1.5 p-3 lg:block ${float}`}>{["reached", "partial", "untouched", "unsearched"].map((s) => <li key={s} className="flex items-center gap-2 text-caption-1-medium text-text-primary"><Dot s={s} />{AREA[s][0]}</li>)}</ul>
    </div>
  );
}

// ---------- one business ----------
const Box = ({ title, children }) => <section className="rounded-2xl border border-separator-border px-4 py-3"><h3 className="pb-1 text-body-medium text-text-primary">{title}</h3>{children}</section>;
function BusinessPanel({ r, all, open, change, onClose }) {
  const others = r.brand ? all.filter((x) => x.brand === r.brand && x.id !== r.id) : [];
  const [note, setNote] = useState(""); const [how, setHow] = useState("Call");
  const facts = [["Type", r.type], ["Area", `${r.area}, ${r.country}`], ["Rating", `${r.rating} from ${r.reviews} reviews`], ["Uses now", r.software || "No software found"], ["Website", r.website || "None"], ["Email", r.email || "None"]];
  return (
    <Drawer isOpen onOpenChange={(o) => !o && onClose()} size="lg" placement="end" aria-label={r.name}>
      <DrawerHeader title={r.name} description={`${r.type} in ${r.area}`} />
      <DrawerBody className="flex flex-col gap-3">
        <div className="flex items-center gap-3 rounded-2xl bg-background-secondary-default p-3"><Avatar size="lg" color="lime" initials={initials(r.name)} /><p className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{r.phone || "No phone"}</p>
          {r.phone && <Button variant="secondary" size="small" iconOnly leadingIcon={RiPhoneLine} aria-label="Call" onClick={() => contact("the phone", r)} />}{isMobile(r) && <Button variant="secondary" size="small" iconOnly leadingIcon={RiWhatsappLine} aria-label="WhatsApp" onClick={() => contact("WhatsApp", r)} />}<Button variant="secondary" size="small" iconOnly leadingIcon={RiMapPinLine} aria-label="Open in Google Maps" onClick={() => contact("Google Maps", r)} /></div>
        <Pick label="Status" options={STATUS} value={r.status} onChange={(status) => change(r.id, { status })} />
        <Box title="Details"><dl className="divide-y divide-separator-border">{facts.map(([k, v]) => <div key={k} className="grid grid-cols-[2fr_3fr] gap-3 py-2"><dt className="text-body-regular text-text-tertiary">{k}</dt><dd className="text-body-regular text-text-primary">{v}</dd></div>)}</dl></Box>
        {others.length > 0 && <Box title={`Other branches of ${r.brand}`}>{others.map((o) => <button key={o.id} type="button" onClick={() => open(o.id)} className="flex w-full items-center justify-between gap-3 py-2 text-start text-body-regular text-text-primary hover:underline"><span>{o.area}</span><Status s={o.status} /></button>)}</Box>}
        <Box title="Contact history">
          <form className="flex flex-col gap-2 py-1" onSubmit={(e) => { e.preventDefault(); if (!note.trim()) return; change(r.id, { notes: [["Today", how, note.trim()], ...r.notes], ...(touched(r) ? {} : { status: "Contacted" }) }); setNote(""); }}>
            <Toggle label="How" value={how} options={["Call", "WhatsApp", "Visit"]} onChange={setHow} /><div className="flex gap-2"><Input aria-label="What happened" placeholder="What happened?" className="min-w-0 flex-1" value={note} onChange={setNote} /><Button type="submit" variant="secondary">Save</Button></div></form>
          {r.notes.map(([d, c, t], i) => <div key={i} className="mt-2 rounded-xl bg-background-secondary-default px-3 py-2"><p className="text-caption-1-medium text-text-tertiary">{`${d} · ${c}`}</p><p className="text-body-regular text-text-primary">{t}</p></div>)}
          {!r.notes.length && <p className="py-2 text-body-regular text-text-tertiary">Nobody has contacted them yet.</p>}
        </Box>
      </DrawerBody>
      <DrawerFooter>{r.status === "Customer" ? <Button variant="secondary" onClick={onClose}>Close</Button> : r.moved ? <Chip color="lime">Moved to New leads (preview)</Chip> : <Button leadingIcon={RiArrowRightLine} onClick={() => change(r.id, { moved: true })}>Move to New leads</Button>}</DrawerFooter>
    </Drawer>
  );
}

// ---------- shell ----------
// The collapsed sidebar keeps the open one's order: toggle, search, Home/Assistant, rows. Mockup only; the build fixes it in dashboard-sidebar.tsx.
const RAIL = 'div:has(> div > [role="tablist"][aria-orientation="vertical"])';
const RAIL_CSS = `${RAIL} > :nth-child(1) { order: 3; padding: 12px 0 0; } ${RAIL} > :nth-child(2) { order: 1; } ${RAIL} > :nth-child(3) { display: contents; }
${RAIL} > :nth-child(3) > :first-child { order: 2; } ${RAIL} > :nth-child(3) > :nth-child(2) { display: none; } ${RAIL} > :nth-child(3) > nav { order: 4; }`;
const NAV = [["overview", "Overview", RiDashboardLine], ["businesses", "Businesses", RiStore2Line], ["leads", "New leads", RiUserAddLine], ["find", "Find customers", RiMapPin2Line], ["commission", "Sales and commission", RiCalculatorLine], ["charges", "Charges", RiReceiptLine], ["subscriptions", "Subscriptions", RiRepeatLine], ["invoices", "Invoices", RiFileTextLine], ["automation", "Automatic billing", RiMailSendLine], ["reports", "Reports", RiBarChartBoxLine]].map(([key, label, icon]) => ({ key, label, icon, onClick: () => key !== "find" && say(`${label} is not part of this mockup.`) }));
const TABS = [["overview", "Overview", RiDashboardLine, "A summary of every business we have found."], ["find", "Find places", RiSearchLine, "Search for businesses in a place you choose."], ["leads", "Leads", RiListUnordered, "Every business a search has found, and how far each one has got."], ["software", "Software lists", RiFileTextLine, "The booking software other businesses already use."], ["customers", "Zennly customers", RiLinksLine, "Which businesses already use Zennly."], ["runs", "Runs", RiHistoryLine, "Every search that has been run."]];
// Phone: the same menu as the app dashboard (StaffSidebar on stage): a floating bar at the bottom with the main pages, the rest under More.
const PRIMARY = { overview: "Overview", businesses: "Businesses", leads: "Leads", find: "Find" };
const other = (key, label, icon) => ({ key, label, icon, onClick: () => say(`${label} is not part of this mockup.`) });
const MORE = [["Billing", NAV.filter((n) => !PRIMARY[n.key])], ["Assistant", [other("chat", "New chat", RiSparklingLine), other("inbox", "Inbox", RiInbox2Line)]], ["Account", [other("settings", "Settings", RiSettings3Line), other("signout", "Sign out", RiLogoutBoxRLine)]]];
function PhoneNav() {
  const [more, setMore] = useState(false); const [small, setSmall] = useState(false); const back = useRef(null); const opener = useRef(null);
  const close = () => { setMore(false); opener.current?.focus(); };
  useEffect(() => { let t; const on = () => { setSmall(true); clearTimeout(t); t = setTimeout(() => setSmall(false), 300); }; document.addEventListener("scroll", on, { capture: true, passive: true }); return () => { document.removeEventListener("scroll", on, { capture: true }); clearTimeout(t); }; }, []);
  useEffect(() => { if (!more) return undefined; back.current?.querySelector("button")?.focus(); document.body.style.overflow = "hidden"; const key = (e) => e.key === "Escape" && close(); window.addEventListener("keydown", key); return () => { document.body.style.overflow = ""; window.removeEventListener("keydown", key); }; }, [more]);
  const pill = (on) => `flex min-w-[58px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full px-2 transition-all duration-200 ${small ? "py-1" : "py-1.5"} ${on ? "bg-status-lime-background text-status-lime-text" : "text-text-secondary hover:bg-background-secondary-hover"}`;
  const word = "text-[10px] leading-none font-medium whitespace-nowrap";
  return (
    <div className="contents lg:hidden">
      <nav aria-label="Main menu" inert={more} className={`fixed left-1/2 z-sidebar flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-separator-border bg-background-primary-default shadow-spa-elevated transition-all duration-200 ease-out bottom-1 ${small ? "px-1.5 py-1" : "px-2 py-1.5"}`}>
        {NAV.filter((n) => PRIMARY[n.key]).map(({ key, label, icon: Icon, onClick }) => <button key={key} type="button" aria-label={label} aria-current={key === "find" ? "page" : undefined} onClick={onClick} className={pill(key === "find")}><Icon className="size-5" aria-hidden /><span className={word}>{PRIMARY[key]}</span></button>)}
        <button ref={opener} type="button" aria-label="More" aria-expanded={more} onClick={() => setMore(true)} className={pill(more)}><RiMoreLine className="size-5" aria-hidden /><span className={word}>More</span></button>
      </nav>
      {more && <div ref={back} role="dialog" aria-modal="true" aria-label="More" className="fixed inset-0 z-modal flex animate-slide-in-right flex-col bg-background-primary-default">
        <div className="flex shrink-0 items-center gap-2 border-b border-separator-border px-3 py-2.5"><Button variant="ghost" size="small" iconOnly leadingIcon={RiArrowLeftLine} aria-label="Back" onClick={close} /><h2 className="text-title-2-medium text-text-primary">More</h2></div>
        <div className="flex-1 overflow-y-auto pb-6">{MORE.map(([title, items]) => <section key={title} className="border-b border-separator-border py-2 last:border-b-0"><h3 className="px-4 pt-2 pb-1 text-caption-1-medium text-text-tertiary">{title}</h3>
          {items.map(({ key, label, icon: Icon, onClick }) => <button key={key} type="button" onClick={() => { close(); onClick(); }} className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-start hover:bg-background-secondary-hover"><Icon className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden /><span className="flex-1 text-body-medium text-text-primary">{label}</span><RiArrowRightSLine className="size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden /></button>)}</section>)}</div>
      </div>}
    </div>
  );
}
function App() {
  const [params, setParams] = useSearchParams(); const tab = params.get("tab") || "overview";
  const [all, setAll] = useState(ROWS); const [country, setCountry] = useState("Nepal"); const [at, setAt] = useState("Thamel"); const [from, setFrom] = useState({});
  const [collapsed, setCollapsed] = useState(false); const [dark, setDark] = useState(params.has("dark"));
  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);
  const [runs, setRuns] = useState(RUNS); const [run, setRun] = useState({ state: "idle", step: 0 }); const [names, setNames] = useState(["FitFlow", "Chairlyo", "Fresha", "GymUdaan"]);
  useEffect(() => { const t = setTimeout(() => document.querySelector('main [role="tab"][aria-selected="true"]')?.scrollIntoView({ inline: "center", block: "nearest" }), 150); return () => clearTimeout(t); }, [tab]); // phone: the open tab is always in view
  const [toast, setToast] = useState(""); say = setToast;
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(""), 3500); return () => clearTimeout(t); }, [toast]);
  useEffect(() => {
    if (run.state === "running") { const t = setInterval(() => setRun((r) => (r.state !== "running" ? r : r.step >= r.total ? { ...r, state: "done" } : { ...r, step: r.step + 1 })), 700); return () => clearInterval(t); }
    if (run.state === "idle" || run.kind === "Research") return undefined;
    const [area, lat, lng] = PLACES.find((x) => x[0] === run.place); const added = savedBy(run); const social = run.kind !== "Google Maps";
    const fresh = Array.from({ length: added }, () => ({ ...make(area, "Nepal", lat, lng), status: "To contact", notes: [], ...(social ? { phone: null } : {}) }));
    setAll((x) => [...x, ...fresh]);
    setRuns((x) => [{ id: `run-${x.length}`, area, at: `Today, ${new Date().toTimeString().slice(0, 5)}`, searches: run.step, seen: run.step * 7, added, state: run.state === "done" ? "Finished" : "Stopped" }, ...x]);
    say(`${area}: ${added} new businesses saved to To contact.`); return undefined;
  }, [run.state]);
  const addSoftware = (name) => { const ids = all.filter((r) => r.country === country && r.website && !r.software).slice(0, 3).map((r) => r.id); setNames((x) => [...x, name]); setAll((x) => x.map((r) => (ids.includes(r.id) ? { ...r, software: name } : r))); say(`${ids.length} businesses use ${name}.`); };
  const note = toast && <p role="status" className="toast-bottom fixed left-1/2 z-toast w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl border border-separator-border bg-background-primary-default px-4 py-3 text-body-medium text-text-primary shadow-spa-elevated">{toast}</p>;
  const nepal = useMemo(() => all.filter((r) => r.country === "Nepal"), [all]); const areas = useMemo(() => areasOf(nepal, runs), [nepal, runs]);
  const rows = useMemo(() => all.filter((r) => r.country === country), [all, country]);
  const change = (id, p) => setAll((x) => x.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const addBranches = (brand, list) => setAll((x) => [...x, ...list.map((b, k) => ({ id: `new-${x.length + k}`, name: `${brand}, ${b.area}`, brand, type: "Spa", country: "Nepal", area: b.area, city: b.city, phone: b.phone, lat: b.lat, lng: b.lng, status: "Customer", software: null, website: null, email: null, rating: "4.5", reviews: 0, notes: [["Today", "Added", "Added as a Zennly customer."]] }))]);
  const mark = (id, status) => change(id, { status }); const go = (t) => setParams({ tab: t }); const open = (id) => setParams({ tab, id });
  const picked = all.find((r) => r.id === params.get("id")); const panel = picked && <BusinessPanel key={picked.id} r={picked} all={all} open={open} change={change} onClose={() => go(tab)} />;
  if (tab === "map") return <><MapPage rows={nepal} areas={areas} open={open} back={() => go("overview")} />{panel}{note}</>;
  const side = { selected: "find", tabs: [{ key: "home", label: "Home", icon: RiHome5Line, items: NAV }, { key: "assistant", label: "Assistant", icon: RiSparklingLine, items: [["chat", "New chat", RiAddLine], ["inbox", "Inbox", RiInbox2Line]].map(([key, label, icon]) => ({ key, label, icon, onClick: () => say(`${label} is not part of this mockup.`) })) }],
    brand: ({ collapsed: c }) => (c ? null : <div className="flex items-center gap-2"><BrandMark className="ml-1 h-6 w-auto" /><Chip color="neutral">Platform</Chip></div>),
    footerItems: [{ key: "settings", label: "Settings", icon: RiSettings3Line, onClick: () => say("Settings is not part of this mockup.") }], footer: () => null, onQuickSearch: () => {} };
  const hasCountry = ["leads", "software"].includes(tab);
  return (
    <div className="platform-shell flex min-h-dvh gap-3 bg-background-primary-default p-3">
      <style>{RAIL_CSS}</style>
      <div className="sticky top-3 hidden h-[calc(100dvh-24px)] lg:block"><AppSidebar {...side} className="h-full" collapsed={collapsed} onCollapsedChange={setCollapsed} /></div>
      <PhoneNav />
      <main className="min-w-0 flex-1 space-y-4 p-1 max-lg:pb-24 lg:px-5 lg:pt-1">
        <div className="flex items-center gap-2"><Breadcrumb><BreadcrumbItem current>Find customers</BreadcrumbItem></Breadcrumb>
          <Button className="ms-auto" variant="ghost" size="small" iconOnly leadingIcon={dark ? RiSunLine : RiMoonLine} aria-label="Light or dark" onClick={() => setDark(!dark)} /></div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><div className="flex flex-wrap items-center gap-2"><h1 className="text-title-2-medium text-text-primary">Find customers</h1><Chip color="yellow">Mockup, sample data</Chip></div><p className="text-body-regular text-text-secondary">{TABS.find((t) => t[0] === tab)?.[3]}</p></div>
          <div className="flex items-center gap-2">{hasCountry && <Filter label="Country" options={COUNTRIES} value={country} onChange={setCountry} />}<Button leadingIcon={RiMapLine} onClick={() => go("map")}>Open map</Button></div>
        </div>
        <div className="overflow-x-auto overflow-y-hidden"><Tabs selectedKey={tab} onSelectionChange={(k) => { setFrom({}); go(String(k)); }}><TabList aria-label="Find customers">{TABS.map(([id, label, icon]) => <Tab key={id} id={id} icon={icon}>{label}</Tab>)}</TabList></Tabs></div>
        {tab === "overview" && <Overview last={runs[0]} rows={nepal} areas={areas} mark={mark} open={open} search={(name) => { setAt(name); go("find"); }} leads={(to) => { setCountry("Nepal"); setFrom(to); go("leads"); }} />}
        {tab === "find" && <FindPlaces last={runs[0]} areas={areas} at={at} setAt={setAt} run={run} setRun={setRun} />}
        {tab === "leads" && <Leads key={country + JSON.stringify(from)} start={from} rows={rows} open={open} mark={mark} />}
        {tab === "software" && <Software rows={rows} country={country} open={open} names={names} addSoftware={addSoftware} />}
        {tab === "customers" && <Customers rows={nepal} mark={mark} open={open} add={addBranches} />}
        {tab === "runs" && <Runs runs={runs} />}
      </main>
      {panel}{note}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<BrowserRouter><App /></BrowserRouter>);
