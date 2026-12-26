// PREVIEW ONLY. The other 13 settings pages. Fields and actions follow the real panels; all data is made up.
import { useState } from "react";
import { RiCloseLine, RiImageLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Input } from "@/components/base/input/input";
import { SearchField } from "@/components/base/search-field/search-field";
import { Select, SelectItem } from "@/components/base/select/select";
import { Switch } from "@/components/base/switch/switch";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@/components/base/table/table";
import { Textarea } from "@/components/base/textarea/textarea";
import { cx } from "@/utils/cx";
import { Menu, Toolbar, card } from "./settingsPages";

const Status = ({ on }: { on: boolean }) => <Chip color={on ? "lime" : "soft"} variant="caption">{on ? "Active" : "Inactive"}</Chip>;

// One table for every list page: first column is the name, last column the row menu.
function List({ label, cols, rows, actions }: { label: string; cols: string[]; rows: React.ReactNode[][]; actions?: string[] }) {
  const heads = actions ? [...cols, ""] : cols;
  return (
    <div className="@container">
    {/* narrow space: one card per row, so nothing is cut off */}
    <ul aria-label={label} className={cx(card, "divide-y divide-separator-border @2xl:hidden")}>{rows.map((r, i) => (
      <li key={i} className="flex items-start gap-2 p-3">
        <div className="min-w-0 flex-1">
          <div className="text-body-medium text-text-primary">{r[0]}</div>
          <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{r.slice(1).map((c, j) => <div key={j} className="flex items-center gap-1.5"><dt className="text-caption-1-medium text-text-tertiary">{cols[j + 1]}</dt><dd className="text-caption-1-medium text-text-primary">{c}</dd></div>)}</dl>
        </div>
        {actions && <Menu label={String(r[0])} items={actions} />}
      </li>
    ))}</ul>
    <div className={cx(card, "hidden overflow-hidden @2xl:block")}>
      <Table aria-label={label}>
        <TableHeader>{heads.map((h, i) => <TableColumn key={i} id={`c${i}`} isRowHeader={i === 0}>{h || <span className="sr-only">Actions</span>}</TableColumn>)}</TableHeader>
        <TableBody>{rows.map((r, i) => (
          <TableRow key={i} id={i}>{[...r.map((c, j) => <TableCell key={j} className="whitespace-nowrap">{c}</TableCell>), ...(actions ? [<TableCell key="m" className="text-end"><Menu label={String(r[0])} items={actions} /></TableCell>] : [])]}</TableRow>
        ))}</TableBody>
      </Table>
    </div>
    </div>
  );
}

// One settings row: name and help on the left, its control on the right. Every "settings" page is a titled card of these.
const Row = ({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-3 p-4">
    <div className="min-w-0"><p className="text-body-medium text-text-primary">{title}</p>{help && <p className="text-caption-1-medium text-text-secondary">{help}</p>}</div>
    <div className="shrink-0">{children}</div>
  </div>
);
const Card = ({ title, children }: { title?: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-2">{title && <h3 className="text-body-medium text-text-secondary">{title}</h3>}<div className={cx(card, "divide-y divide-separator-border")}>{children}</div></section>
);
const Toggle = ({ title, help, on = false }: { title: string; help?: string; on?: boolean }) => <Row title={title} help={help}><Switch aria-label={title} defaultSelected={on} /></Row>;
const Pick = ({ label, options }: { label: string; options: string[] }) => (
  <Select aria-label={label} defaultSelectedKey={options[0]} triggerClassName="w-44 justify-between">{options.map((o) => <SelectItem key={o} id={o}>{o}</SelectItem>)}</Select>
);

function Services() {
  const [q, setQ] = useState("");
  const all = [["Thai massage", "Massage", "60 min", "NPR 2,500"], ["Oil massage", "Massage", "90 min", "NPR 3,500"], ["Hydra facial", "Facial", "45 min", "NPR 3,200"], ["Foot reflexology", "Massage", "30 min", "NPR 1,500"]];
  return (<>
    <Toolbar text="Services, prices and durations." action="Add service" />
    <SearchField aria-label="Search by service name" placeholder="Search by service name" size="small" value={q} onChange={setQ} className="sm:max-w-xs" />
    <List label="Services" cols={["Service name", "Category", "Duration", "Price", "Active"]} actions={["Edit service", "Delete…"]}
      rows={all.filter((r) => r[0].toLowerCase().includes(q.toLowerCase())).map((r) => [...r, <Switch key="s" aria-label={`${r[0]} active`} defaultSelected />])} />
  </>);
}
const Categories = () => (<>
  <Toolbar text="Groups that organise your services." action="Add category" />
  <Card><Toggle title="Colour calendar cards by category" help="Off: cards show the booking status colour. On: the category colour, with status as the left border." /></Card>
  <List label="Categories" cols={["Category name", "Description", "Calendar colour", "Services", "Status"]} actions={["Edit", "Delete"]}
    rows={[["Massage", "Body and foot work", "bg-status-lime-text", "3", true], ["Facial", "Skin care", "bg-status-yellow-text", "1", true], ["Nails", "Manicure and pedicure", "bg-accent-600", "0", false]].map(([n, d, c, k, a]) => [n, d, <span key="c" className={cx("block size-4 rounded-full", String(c))} aria-label="colour" />, k, <Status key="s" on={a as boolean} />])} />
</>);
const Tiers = () => (<>
  <Toolbar text="Named groups of staff that a service can price differently. Booked appointments keep their price." />
  <Card>{[["Senior", 3], ["Junior", 5], ["Trainee", 0]].map(([n, k]) => (
    <Row key={n} title={String(n)} help={`${k} staff`}><div className="flex items-center gap-1"><Button variant="secondary" size="small">Assign staff</Button><Menu label={String(n)} items={["Rename", "Delete"]} /></div></Row>
  ))}
    <div className="flex gap-2 p-3"><Input aria-label="New tier name" placeholder="Tier name (e.g. Senior)" className="min-w-0 flex-1" /><Button size="small">Add tier</Button></div>
  </Card>
</>);
const Locations = () => (<>
  <Toolbar text="Your branches: add, edit and set them up." action="Add location" />
  <List label="Locations" cols={["Branch", "Address", "Phone", "Status"]} actions={["Edit"]}
    rows={[["Lazimpat", "Lazimpat, Kathmandu", "01-4000001", <Status key="a" on />], ["Jhamsikhel", "Jhamsikhel, Lalitpur", "01-5000002", <Status key="b" on />]]} />
</>);
const Rooms = () => (<>
  <Toolbar text="Rooms customers are booked into." action="Add room" />
  <List label="Rooms" cols={["Room name", "Floor", "Amenities", "Capacity", "Status"]} actions={["Edit", "Delete"]}
    rows={[["Room 1", "Ground", "Shower", "1", <Status key="a" on />], ["Room 2", "First", "Shower, steam", "2", <Status key="b" on />], ["Couple suite", "First", "Bathtub", "2", <Status key="c" on={false} />]]} />
</>);
const BookingSettings = () => (<>
  <Toolbar text="Online booking rules and availability." />
  <Card title="What customers can do">
    <Toggle title="Show staff during booking" on /><Toggle title="Enable staff ratings" /><Toggle title="Enable group booking" on /><Toggle title="Use the confirmation step" />
  </Card>
  <Card title="Rules for staff">
    <Toggle title="Enforce staff availability" on /><Toggle title="Allow overlapping bookings for one staff member" /><Toggle title="Require a customer phone number" on />
    <Toggle title="Several services in one booking" help="Booked together for one person, shown, paid and discounted together." on /><Toggle title="Let staff make an appointment longer" />
  </Card>
</>);
const CalendarSettings = () => {
  const [reasons, setReasons] = useState(["Customer asked", "No show", "Staff unavailable"]);
  const [next, setNext] = useState("");
  return (<>
    <Toolbar text="How the calendar displays, and the cancellation reasons staff can pick." />
    <Card title="Display settings">
      <Row title="Calendar start time" help="The first hour shown."><Pick label="Calendar start time" options={["9:00 AM", "8:00 AM", "10:00 AM"]} /></Row>
      <Row title="Calendar end time"><Pick label="Calendar end time" options={["8:00 PM", "9:00 PM", "10:00 PM"]} /></Row>
      <Row title="Calendar interval"><Pick label="Calendar interval" options={["15 minutes", "30 minutes", "60 minutes"]} /></Row>
      <Toggle title="Show whole hours of a day" />
    </Card>
    <Card title="Cancellation reasons">
      {reasons.map((r) => <Row key={r} title={r}><Button variant="ghost" size="small" iconOnly leadingIcon={RiCloseLine} aria-label={`Remove ${r}`} onClick={() => setReasons(reasons.filter((x) => x !== r))} /></Row>)}
      <div className="flex gap-2 p-3"><Input aria-label="Add reason" placeholder="Add reason" value={next} onChange={setNext} className="min-w-0 flex-1" /><Button size="small" onClick={() => { if (next.trim()) setReasons([...reasons, next.trim()]); setNext(""); }}>Add</Button></div>
    </Card>
  </>);
};
const Closed = () => (<>
  <Toolbar text="Customers can't book online on these dates." action="Add closed date" />
  <List label="Closed dates" cols={["Dates", "Reason", "Days"]} actions={["Edit", "Remove"]} rows={[["5 Oct 2027 – 9 Oct 2027", "Dashain holiday", "5"], ["28 Jan 2027", "Deep cleaning", "1"]]} />
</>);
const Upload = ({ title, help }: { title: string; help: string }) => (
  <Row title={title} help={help}><div className="flex items-center gap-2"><span className="flex size-12 items-center justify-center rounded-lg bg-background-secondary-default"><RiImageLine className="size-5 text-foreground-icon-tertiary" aria-hidden /></span><Button variant="secondary" size="small">Upload</Button></div></Row>
);
const Text = ({ title, value, save }: { title: string; value: string; save: string }) => (
  <section className="flex flex-col gap-1.5"><div className="flex items-center justify-between gap-2"><h3 className="text-body-medium text-text-secondary">{title}</h3><Button variant="secondary" size="xs">{save}</Button></div><Textarea aria-label={title} defaultValue={value} className="w-full" /></section>
);
const Profile = () => (<>
  <Toolbar text="About, amenities and branding shown on your booking page." />
  <Card title="Branding"><Upload title="Logo" help="PNG, JPG, WebP or GIF. Max 5MB." /><Upload title="Hero image" help="Banner on the booking page. Max 5MB." /></Card>
  <Text title="About" value="A quiet Thai spa in the middle of Kathmandu." save="Save about" />
  <Card title="Lists">{[["Amenities", "Shower · Steam · Tea lounge"], ["Included with every visit", "Towel · Welcome drink"], ["Optional extras", "Aroma oil · Hot stones"]].map(([t, v]) => <Row key={t} title={t} help={v}><Button variant="secondary" size="small">Edit</Button></Row>)}</Card>
  <Text title="Policy" value="Please arrive 10 minutes early." save="Save policy" />
</>);
const Roles = () => (<>
  <Toolbar text="Who can open what, and the Reports PIN." />
  <List label="What each role can open" cols={["Can open", "Admin", "Manager", "Staff"]}
    rows={[["Calendar", 1, 1, 1], ["Bookings", 1, 1, 1], ["Reports", 1, 1, 0], ["Settings", 1, 0, 0]].map(([a, ...r]) => [a, ...r.map((v, i) => <Switch key={i} aria-label={`${a} for role ${i}`} defaultSelected={!!v} isDisabled={i === 0} />)])} />
  <Card><Row title="Reports PIN" help="Asked before Reports opens."><Button variant="secondary" size="small">Set PIN</Button></Row></Card>
</>);
const Attendance = () => (<>
  <Toolbar text="How this branch tracks attendance." />
  <Card>
    <Toggle title="Expect a check-in from everyone" help="On: no check-in after the grace period shows as No show. Off: scheduled people count as present." />
    <Row title={'Grace before "late"'} help="Minutes after shift start."><Input aria-label="Grace minutes" type="number" defaultValue="10" className="w-24" /></Row>
    <Row title="Flag an open check-out after" help="Hours after the shift ends."><Input aria-label="Hours" type="number" defaultValue="4" className="w-24" /></Row>
    <div className="flex justify-end p-3"><Button size="small">Save</Button></div>
  </Card>
</>);
const Notifications = () => (<>
  <Toolbar text="What interrupts you: pop-ups, sound and desktop alerts." />
  <List label="Notification settings" cols={["Category", "Pop-up", "Sound"]}
    rows={[["Bookings", "New online bookings, cancels, reschedules"], ["Approvals", "Discount requests and answers"], ["Team", "Missed check-outs, transfers"], ["Stock", "Products running low"], ["Guests", "Renewals, messages to review"]].map(([n, d]) => [
      <span key="n" className="block whitespace-normal"><span className="block text-body-medium text-text-primary">{n}</span><span className="block text-caption-1-medium text-text-secondary">{d}</span></span>,
      <Switch key="p" aria-label={`${n} pop-up`} defaultSelected />, <Switch key="s" aria-label={`${n} sound`} />])} />
  <Card title="Sound and desktop"><Toggle title="Play sounds" on /><Row title="Sound"><Pick label="Sound" options={["Chime", "Bell", "Pop"]} /></Row><Row title="Desktop alerts" help="Shown when the app is in the background."><Button variant="secondary" size="small">Allow</Button></Row></Card>
</>);
const Audit = () => (<>
  <Toolbar text="Every change made in your business, and who made it. Read only." />
  <div className="flex flex-wrap items-center gap-2">
    <Pick label="Table" options={["All tables", "Bookings", "Payments", "Services", "Rooms"]} />
    <Input aria-label="From date" type="date" className="w-44" /><Input aria-label="Record ID" placeholder="Record ID" className="w-44" /><Button size="small" className="self-center">Search</Button>
  </div>
  <List label="Audit log" cols={["Timestamp", "Table", "Action", "Changed by", "Record ID"]}
    rows={[["20 Dec, 11:02", "Bookings", "Update", "Asha Rai", "a41f…9c"], ["20 Dec, 10:47", "Payments", "Insert", "Binod K.", "77be…12"], ["19 Dec, 18:20", "Services", "Update", "Admin", "0d93…e4"]]} />
</>);

export const MORE: Record<string, () => React.ReactNode> = {
  Services, Categories, "Price Tiers": Tiers, Locations, Rooms, "Booking Settings": BookingSettings, "Calendar Settings": CalendarSettings,
  "Closed Dates": Closed, "Business Profile": Profile, "Roles & access": Roles, Attendance, Notifications, "Audit Log": Audit,
};
