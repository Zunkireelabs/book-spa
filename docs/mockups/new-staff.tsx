// PREVIEW ONLY (docs/mockups). The whole "New staff" page on the REAL installed BoardUI parts (Input, Select, RadioCard, Switch, Textarea,
// NumberField, TagGroup, TimeField, Checkbox, Tabs, Chip, Button). Click the round picture to add a photo. Sample data. Not imported by the app.
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Time } from "@internationalized/date";
import { RiArrowLeftSLine, RiCameraLine, RiAddLine, RiDeleteBinLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Input } from "@/components/base/input/input";
import { NumberField } from "@/components/base/number-field/number-field";
import { RadioGroup } from "@/components/base/radio/radio";
import { RadioCard } from "@/components/base/radio/radio-card";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Select, SelectItem } from "@/components/base/select/select";
import { Switch } from "@/components/base/switch/switch";
import { Tab, TabList, TabPanel, Tabs } from "@/components/base/tabs/tabs";
import { Tag, TagGroup } from "@/components/base/tag-group/tag-group";
import { Textarea } from "@/components/base/textarea/textarea";
import { TimeField } from "@/components/base/time-field/time-field";
import { cx } from "@/utils/cx";

const initials = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";

function Card({ title, hint, children, aside }: { title: string; hint?: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="flex w-full min-w-0 flex-col rounded-2xl border border-border-table">
      <div className="flex items-start justify-between gap-3 border-b border-separator-border px-5 py-3.5">
        <div><h3 className="text-body-medium text-text-primary">{title}</h3>{hint && <p className="text-body-regular text-text-tertiary">{hint}</p>}</div>
        {aside}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

/* ---------- Profile ---------- */
function Profile({ s }: { s: State }) {
  const [draft, setDraft] = useState("");
  const addTag = () => { const v = draft.trim(); if (v && !s.tags.includes(v)) s.setTags([...s.tags, v]); setDraft(""); };
  return (
    <div className="flex flex-col gap-5">
      <Card title="Basics" hint="Who this staff is.">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Full name" isRequired placeholder="e.g. Anjali Thapa" value={s.name} onChange={s.setName} className="sm:col-span-2" />
          <Select label="Gender" defaultSelectedKey="Female"><SelectItem id="Male" textValue="Male">Male</SelectItem><SelectItem id="Female" textValue="Female">Female</SelectItem></Select>
          <Select label="Pronouns" placeholder="Select pronouns">{["He/Him", "She/Her", "They/Them", "Prefer not to say"].map((p) => <SelectItem key={p} id={p} textValue={p}>{p}</SelectItem>)}</Select>
          <Select label="Branch" hint="Their hours and bookings follow this branch." defaultSelectedKey="laz"><SelectItem id="laz" textValue="Lazimpat Studio">Lazimpat Studio</SelectItem><SelectItem id="pat" textValue="Patan">Patan</SelectItem></Select>
          <Select label="Position" placeholder="Pick a position"><SelectItem id="b" textValue="Beautician">Beautician</SelectItem><SelectItem id="h" textValue="Hair stylist">Hair stylist</SelectItem></Select>
        </div>
      </Card>

      <Card title="Type" hint="Service staff can be booked. Support staff (front desk, cleaning) can't.">
        <RadioGroup aria-label="Type" value={s.type} onChange={s.setType} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <RadioCard value="service" title="Service staff" description="Delivers bookable services" />
          <RadioCard value="support" title="Support staff" description="Not assigned to bookings" />
        </RadioGroup>
      </Card>

      <Card title="Contact" hint="Only your team sees this.">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Phone" placeholder="98XXXXXXXX" leadingAddon={<span className="text-body-medium text-text-secondary">+977</span>} />
          <Input label="Email" type="email" placeholder="e.g. anjali@example.com" />
          <Input label="Address" /><Input label="City" />
        </div>
      </Card>

      {s.type === "service" && (
        <Card title="Online profile" hint="Shown to customers on the booking page." aside={<Switch aria-label="Show on online booking" isSelected={s.online} onChange={s.setOnline}>{s.online ? "Shown online" : "Hidden online"}</Switch>}>
          <div className={cx("flex flex-col gap-4 transition-opacity", !s.online && "pointer-events-none opacity-50")}>
            <Textarea label="Bio" rows={3} maxLength={280} showCount placeholder="A short bio shown on the booking page" value={s.bio} onChange={s.setBio} />
            <NumberField label="Experience (years)" minValue={0} className="max-w-[200px]" value={s.years} onChange={s.setYears} />
            <div>
              <TagGroup label="Specialties" items={s.tags.map((t) => ({ id: t }))} onRemove={(keys) => s.setTags(s.tags.filter((t) => !keys.has(t)))} emptyState="None yet">{(i: { id: string }) => <Tag id={i.id}>{i.id}</Tag>}</TagGroup>
              <Input aria-label="Add a specialty" placeholder="Type a specialty and press Enter" value={draft} onChange={setDraft} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }} className="mt-2" />
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ---------- Services ---------- */
const CATS = [
  { name: "Facial", items: [["Hydra Facial", 60, 3200], ["Classic Facial", 45, 1800], ["Deep Cleanse", 50, 2400]] },
  { name: "Brows", items: [["Brow Tint", 20, 500], ["Brow Threading", 10, 300]] },
  { name: "Hair", items: [["Hair Colour", 90, 2500], ["Haircut", 30, 800]] },
] as const;
function Services({ s }: { s: State }) {
  const [ticked, setTicked] = useState<Set<string>>(new Set(["Hydra Facial", "Brow Tint"]));
  const [f, setF] = useState("all");
  const all = CATS.flatMap((c) => c.items.map((i) => i[0]));
  const toggle = (n: string) => setTicked((p) => { const x = new Set(p); x.has(n) ? x.delete(n) : x.add(n); return x; });
  const first = s.name.trim().split(/\s+/)[0] || "this staff";
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-body-regular text-text-secondary">What {first} can be booked for. Unticked services won't offer {first} on the calendar or online.</p>
        <SegmentedControl aria-label="Filter" selectedKeys={new Set([f])} onSelectionChange={(k) => { const n = [...k][0]; if (n) setF(String(n)); }}>
          <SegmentedControlItem id="all">All {all.length}</SegmentedControlItem><SegmentedControlItem id="on">Ticked {ticked.size}</SegmentedControlItem><SegmentedControlItem id="off">Not ticked {all.length - ticked.size}</SegmentedControlItem>
        </SegmentedControl>
      </div>
      {CATS.map((c) => {
        const rows = c.items.filter((i) => f === "all" || (f === "on") === ticked.has(i[0]));
        if (!rows.length) return null;
        const n = c.items.filter((i) => ticked.has(i[0])).length;
        return (
          <section key={c.name} className="rounded-2xl border border-border-table">
            <div className="flex items-center gap-3 border-b border-separator-border px-4 py-3">
              <Checkbox aria-label={`All ${c.name}`} isSelected={n === c.items.length} isIndeterminate={n > 0 && n < c.items.length} onChange={(v) => setTicked((p) => { const x = new Set(p); c.items.forEach((i) => (v ? x.add(i[0]) : x.delete(i[0]))); return x; })} />
              <span className="text-body-medium text-text-primary">{c.name}</span><Chip variant="caption" color="gray">{n} of {c.items.length}</Chip>
            </div>
            <ul>
              {rows.map((i, k) => (
                <li key={i[0]} className={cx("flex items-center gap-3 px-4 py-2.5", k > 0 && "border-t border-separator-border")}>
                  <Checkbox aria-label={i[0]} isSelected={ticked.has(i[0])} onChange={() => toggle(i[0])} />
                  <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{i[0]}</span>
                  <span className="hidden w-20 text-body-regular text-text-secondary sm:block">{i[1]} min</span>
                  <Chip variant="subtle" color="gray">NPR {i[2].toLocaleString("en-IN")}</Chip>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/* ---------- Working hours ---------- */
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function Hours() {
  const [on, setOn] = useState<boolean[]>([false, true, true, true, true, true, true]);
  const [brk, setBrk] = useState<Record<number, boolean>>({ 1: true, 2: true, 3: true, 4: true, 5: true });
  return (
    <section className="rounded-2xl border border-border-table">
      <div className="border-b border-separator-border px-5 py-3.5"><h3 className="text-body-medium text-text-primary">The usual week</h3><p className="text-body-regular text-text-tertiary">Shown on the calendar as shading. Bookings can still be made outside these hours.</p></div>
      <ul>
        {DAYS.map((d, i) => (
          <li key={d} className={cx("flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3", i > 0 && "border-t border-separator-border")}>
            <Switch aria-label={`${d} working`} isSelected={on[i]} onChange={(v) => setOn(on.map((x, j) => (j === i ? v : x)))} />
            <span className="w-28 text-body-medium text-text-primary">{d}</span>
            {on[i] ? (
              <>
                <TimeField aria-label="Start" size="small" className="w-[130px]" defaultValue={new Time(10)} /><span className="text-body-regular text-text-tertiary">to</span><TimeField aria-label="End" size="small" className="w-[130px]" defaultValue={new Time(18)} />
                {brk[i] ? <span className="flex items-center gap-2"><Chip variant="caption" color="gray">Lunch 1:00pm – 2:00pm</Chip><Button variant="ghost" size="small" iconOnly leadingIcon={RiDeleteBinLine} aria-label="Remove break" onClick={() => setBrk({ ...brk, [i]: false })} /></span>
                  : <Button variant="ghost" size="small" leadingIcon={RiAddLine} onClick={() => setBrk({ ...brk, [i]: true })}>Break</Button>}
                <span className="ms-auto text-body-regular text-text-secondary tabular-nums">{brk[i] ? "7h" : "8h"}</span>
              </>
            ) : <span className="text-body-regular text-text-tertiary">Not working on this day</span>}
          </li>
        ))}
      </ul>
      <div className="border-t border-separator-border px-5 py-3 text-body-regular text-text-secondary">Week total <b className="font-medium text-text-primary">42h</b> · breaks taken off</div>
    </section>
  );
}

/* ---------- Page ---------- */
type State = ReturnType<typeof useForm>;
function useForm() {
  const [name, setName] = useState(""); const [photo, setPhoto] = useState<string | null>(null); const [type, setType] = useState("service");
  const [online, setOnline] = useState(true); const [bio, setBio] = useState(""); const [years, setYears] = useState<number>(NaN);
  const [tags, setTags] = useState(["Hydra Facial", "Brow Tint"]);
  return { name, setName, photo, setPhoto, type, setType, online, setOnline, bio, setBio, years, setYears, tags, setTags };
}

function Preview({ s }: { s: State }) {
  return (
    <aside className="sticky top-6 hidden w-[280px] shrink-0 self-start xl:block">
      <p className="mb-2 text-caption-1-medium text-text-tertiary">HOW CUSTOMERS SEE THEM</p>
      <div className="rounded-2xl border border-border-table p-4">
        {s.type === "support" ? <p className="text-body-regular text-text-secondary">Support staff don't appear on the booking page.</p> : !s.online ? <p className="text-body-regular text-text-secondary">Hidden from online booking.</p> : (
          <div className="flex flex-col items-center gap-2 text-center">
            <span className="grid size-20 place-items-center overflow-hidden rounded-full bg-avatar-neutral-background text-title-2-medium text-text-secondary">{s.photo ? <img src={s.photo} alt="" className="size-full object-cover" /> : initials(s.name)}</span>
            <p className="text-body-medium text-text-primary">{s.name.trim() || "Full name"}</p>
            <p className="text-body-regular text-text-secondary">Beautician{Number.isFinite(s.years) ? ` · ${s.years} yr` : ""}</p>
            {s.bio && <p className="text-body-regular text-text-secondary">{s.bio}</p>}
            <div className="flex flex-wrap justify-center gap-1">{s.tags.map((t) => <Chip key={t} variant="caption" color="gray">{t}</Chip>)}</div>
          </div>
        )}
      </div>
    </aside>
  );
}

function Page() {
  const s = useForm();
  const [tab, setTab] = useState("profile");
  const file = useRef<HTMLInputElement>(null);
  const ok = s.name.trim().length > 0;
  return (
    <div className="mx-auto max-w-[1180px] px-8 pb-12 pt-6">
      <p className="text-caption-1-medium text-text-tertiary">PREVIEW · for approval · nothing is wired into the app</p>
      <nav className="mt-3 flex items-center gap-1 text-body-medium text-text-tertiary"><RiArrowLeftSLine className="size-4" />Staff <span>/</span> <span className="text-text-primary">Add staff</span></nav>

      <section className="mt-4 overflow-hidden rounded-2xl border border-border-table">
        {/* Cover banner, as on the current staff page. Colours copied from it (not BoardUI tokens). */}
        <div className="h-[120px] bg-linear-to-br from-[#E3ECE0] via-[#F7F1E3] to-[#E8DFD6]" aria-hidden />
        <div className="flex flex-wrap items-end gap-5 px-6 pb-5">
          <button type="button" onClick={() => file.current?.click()} aria-label={s.photo ? "Change photo" : "Add photo"} className="group relative -mt-11 shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2">
            <span className="grid size-[92px] place-items-center overflow-hidden rounded-full bg-avatar-neutral-background text-title-1-medium text-text-secondary ring-4 ring-background-primary-default">{s.photo ? <img src={s.photo} alt="" className="size-full object-cover" /> : initials(s.name)}</span>
            <span className="absolute bottom-1 right-1 grid size-7 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-foreground-icon-primary shadow-xs group-hover:bg-background-primary-hover"><RiCameraLine className="size-4" /></span>
          </button>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) s.setPhoto(URL.createObjectURL(f)); }} />
          <div className="min-w-0 flex-1 pt-3">
            <h1 className="text-title-1-medium text-text-primary">{s.name.trim() || "New staff"}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-body-regular text-text-secondary">Staff · Lazimpat Studio<Chip variant="caption" color={s.type === "service" ? "lime" : "gray"}>{s.type === "service" ? "Service staff" : "Support staff"}</Chip></div>
          </div>
          <div className="flex items-center gap-2 pb-1">
            <Button variant="secondary" size="small" leadingIcon={RiCameraLine} onClick={() => file.current?.click()}>{s.photo ? "Change photo" : "Add photo"}</Button>
            {s.photo && <Button variant="ghost" size="small" onClick={() => s.setPhoto(null)}>Remove</Button>}
          </div>
          <p className="w-full text-caption-1-regular text-text-tertiary">JPG, PNG, WebP or GIF · up to 2 MB</p>
        </div>
      </section>

      <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="mt-5">
        <TabList aria-label="Staff sections"><Tab id="profile">Profile</Tab>{s.type === "service" && <Tab id="services">Services</Tab>}<Tab id="hours">Working hours</Tab></TabList>
        <div className="flex gap-6 pt-5">
          <div className="min-w-0 flex-1">
            <TabPanel id="profile"><Profile s={s} /></TabPanel>
            <TabPanel id="services"><Services s={s} /></TabPanel>
            <TabPanel id="hours"><Hours /></TabPanel>
          </div>
          {tab === "profile" && <Preview s={s} />}
        </div>
      </Tabs>

      <div className="mt-6 flex items-center justify-between gap-3 border-t border-separator-border pt-4">
        <p className="text-body-regular text-text-secondary">{ok ? "Ready to create. Services and hours can be changed any time." : "Add a name to create this staff"}</p>
        <div className="flex gap-2"><Button variant="secondary">Cancel</Button><Button disabled={!ok}>Create staff</Button></div>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
