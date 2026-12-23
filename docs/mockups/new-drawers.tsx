// PREVIEW ONLY (docs/mockups). "Add location" and "Add service" as a RIGHT DRAWER over the list, on the REAL installed BoardUI Drawer
// (+ Input, Select, Switch, TimeField, Textarea, NumberField, Button). Click the two buttons. Sample data. Not imported by the app.
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Time } from "@internationalized/date";
import { RiAddLine, RiImageAddLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "@/components/base/drawer/drawer";
import { Input } from "@/components/base/input/input";
import { NumberField } from "@/components/base/number-field/number-field";
import { Select, SelectItem } from "@/components/base/select/select";
import { Switch } from "@/components/base/switch/switch";
import { Textarea } from "@/components/base/textarea/textarea";
import { TimeField } from "@/components/base/time-field/time-field";
import { AppShellMock } from "./AppShellMock";
import { cx } from "@/utils/cx";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function LocationDrawer({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (o: boolean) => void }) {
  const [name, setName] = useState(""); const [photo, setPhoto] = useState<string | null>(null);
  const [open, setOpen] = useState<boolean[]>([true, true, true, true, true, true, false]);
  const file = useRef<HTMLInputElement>(null);
  return (
    <Drawer size="lg" isOpen={isOpen} onOpenChange={onOpenChange}>
      {({ close }) => (<>
        <DrawerHeader title="Add location" description="A place customers can book. Rooms and staff are added to it afterwards." />
        <DrawerBody className="flex flex-col gap-6">
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => file.current?.click()} aria-label="Add photo" style={{ height: 88, width: 140 }} className="grid shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-border-button-default bg-background-secondary-default text-foreground-icon-primary hover:bg-background-secondary-hover">
              {photo ? <img src={photo} alt="" className="size-full object-cover" /> : <RiImageAddLine className="size-6" />}
            </button>
            <input ref={file} type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) setPhoto(URL.createObjectURL(f)); }} />
            <div><p className="text-body-medium text-text-primary">Photo</p><p className="text-body-regular text-text-tertiary">Shown on the booking page. Optional. JPG, PNG, WebP or GIF, up to 2 MB.</p></div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Name" isRequired placeholder="e.g. Lazimpat Studio" value={name} onChange={setName} className="sm:col-span-2" />
            <Input label="Address" placeholder="Street, area, city" className="sm:col-span-2" />
            <Input label="Phone" placeholder="98XXXXXXXX" leadingAddon={<span className="text-body-medium text-text-secondary">+977</span>} />
            <Input label="Map link" hint="Optional" placeholder="https://maps.google.com/..." />
          </div>
          <div>
            <p className="text-body-medium text-text-primary">Opening hours</p>
            <p className="mb-2 text-body-regular text-text-tertiary">Customers see these when they book.</p>
            <ul className="rounded-2xl border border-border-table">
              {DAYS.map((d, i) => (
                <li key={d} className={cx("flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5", i > 0 && "border-t border-separator-border")}>
                  <Switch aria-label={`${d} open`} isSelected={open[i]} onChange={(v) => setOpen(open.map((x, j) => (j === i ? v : x)))} />
                  <span className="w-24 text-body-medium text-text-primary">{d}</span>
                  {open[i] ? <><TimeField aria-label="Opens" size="small" className="w-[120px]" defaultValue={new Time(10)} /><span className="text-body-regular text-text-tertiary">to</span><TimeField aria-label="Closes" size="small" className="w-[120px]" defaultValue={new Time(18)} /></> : <span className="text-body-regular text-text-tertiary">Closed</span>}
                </li>
              ))}
            </ul>
          </div>
        </DrawerBody>
        <DrawerFooter><Button variant="secondary" onClick={close}>Cancel</Button><Button disabled={!name.trim()} onClick={close}>Create location</Button></DrawerFooter>
      </>)}
    </Drawer>
  );
}

function ServiceDrawer({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (o: boolean) => void }) {
  const [name, setName] = useState(""); const [type, setType] = useState("fixed"); const [online, setOnline] = useState(true);
  return (
    <Drawer size="md" isOpen={isOpen} onOpenChange={onOpenChange}>
      {({ close }) => (<>
        <DrawerHeader title="Add service" description="Available for booking at every location as soon as it is created." />
        <DrawerBody className="flex flex-col gap-4">
          <Input label="Name" isRequired placeholder="e.g. Hydra Facial" value={name} onChange={setName} />
          <div className="grid grid-cols-2 gap-4">
            <Select label="Category" placeholder="Pick one"><SelectItem id="f" textValue="Facial">Facial</SelectItem><SelectItem id="b" textValue="Brows">Brows</SelectItem><SelectItem id="h" textValue="Hair">Hair</SelectItem></Select>
            <NumberField label="Duration (min)" minValue={1} defaultValue={60} />
          </div>
          <Textarea label="Description" rows={3} placeholder="Shown to customers when they book" />
          <Select label="Price type" selectedKey={type} onSelectionChange={(k) => setType(String(k))}>
            {[["fixed", "Fixed"], ["free", "Free"], ["tiered", "Tiered by staff"], ["calendar_only", "Calendar only"], ["none", "No default"]].map(([id, l]) => <SelectItem key={id} id={id} textValue={l}>{l}</SelectItem>)}
          </Select>
          {(type === "fixed" || type === "tiered") && <NumberField label={type === "tiered" ? "Standard price (NPR)" : "Price (NPR)"} minValue={1} placeholder="2000" />}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-border-table px-4 py-3">
            <div><p className="text-body-medium text-text-primary">Bookable online</p><p className="text-body-regular text-text-tertiary">Customers can pick it on the booking page.</p></div>
            <Switch aria-label="Bookable online" isSelected={online} onChange={setOnline} />
          </div>
          <p className="text-body-regular text-text-secondary">Staff, locations, price tiers, offers, combos and buffer time are set on the service's own page once it exists.</p>
        </DrawerBody>
        <DrawerFooter><Button variant="secondary" onClick={close}>Cancel</Button><Button disabled={!name.trim()} onClick={close}>Create service</Button></DrawerFooter>
      </>)}
    </Drawer>
  );
}

function Page() {
  const [loc, setLoc] = useState(true); const [svc, setSvc] = useState(false);
  return (
    <AppShellMock active="Settings">
      <div className="px-8 py-6">
        <p className="text-caption-1-medium text-text-tertiary">PREVIEW · for approval · nothing is wired into the app</p>
        <div className="mt-3 flex items-center justify-between"><h1 className="text-title-1-medium text-text-primary">Locations & services (stand-in list)</h1>
          <div className="flex gap-2"><Button variant="secondary" leadingIcon={RiAddLine} onClick={() => setSvc(true)}>Add service</Button><Button leadingIcon={RiAddLine} onClick={() => setLoc(true)}>Add location</Button></div></div>
        <ul className="mt-5 rounded-2xl border border-border-table">{["Lazimpat Studio", "Patan", "Hydra Facial", "Brow Tint"].map((n, i) => <li key={n} className={cx("flex items-center justify-between px-5 py-3 text-body-medium text-text-primary", i > 0 && "border-t border-separator-border")}>{n}<Chip variant="caption" color="gray">{i < 2 ? "Location" : "Service"}</Chip></li>)}</ul>
      </div>
      <LocationDrawer isOpen={loc} onOpenChange={setLoc} /><ServiceDrawer isOpen={svc} onOpenChange={setSvc} />
    </AppShellMock>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
