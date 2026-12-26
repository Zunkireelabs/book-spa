// PREVIEW ONLY (docs/mockups). The whole "Add location" page on the REAL installed BoardUI parts (Input, Switch, TimeField, Chip, Button). Click the photo box to add a picture. Sample data. Not imported by the app.
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Time } from "@internationalized/date";
import { RiArrowLeftSLine, RiImageAddLine, RiMapPinLine, RiPhoneLine, RiTimeLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Input } from "@/components/base/input/input";
import { Switch } from "@/components/base/switch/switch";
import { TimeField } from "@/components/base/time-field/time-field";
import { cx } from "@/utils/cx";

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

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function Page() {
  const [name, setName] = useState(""); const [address, setAddress] = useState(""); const [phone, setPhone] = useState(""); const [map, setMap] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [open, setOpen] = useState<boolean[]>([true, true, true, true, true, true, false]);
  const file = useRef<HTMLInputElement>(null);
  const ok = name.trim().length > 0;
  const nOpen = open.filter(Boolean).length;

  return (
    <div className="mx-auto max-w-[1180px] px-8 pb-12 pt-6">
      <p className="text-caption-1-medium text-text-tertiary">PREVIEW · for approval · nothing is wired into the app</p>
      <nav className="mt-3 flex items-center gap-1 text-body-medium text-text-tertiary"><RiArrowLeftSLine className="size-4" />Locations <span>/</span> <span className="text-text-primary">Add location</span></nav>
      <h1 className="mt-3 text-title-1-medium text-text-primary">Add location</h1>
      <p className="mt-1 text-body-regular text-text-secondary">A place customers can book. Rooms and staff are added to it afterwards.</p>

      <div className="mt-5 flex gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <Card title="Photo" hint="Shown on the booking page when customers choose a location. Leave empty for a plain icon tile.">
            <div className="flex flex-wrap items-center gap-5">
              <button type="button" onClick={() => file.current?.click()} aria-label={photo ? "Change photo" : "Add photo"} className="grid h-[120px] w-[200px] shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-border-button-default bg-background-secondary-default text-foreground-icon-primary hover:bg-background-secondary-hover focus-visible:outline-2 focus-visible:outline-offset-2">
                {photo ? <img src={photo} alt="" className="size-full object-cover" /> : <span className="flex flex-col items-center gap-1 text-body-regular text-text-secondary"><RiImageAddLine className="size-6" />Add a photo</span>}
              </button>
              <input ref={file} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) setPhoto(URL.createObjectURL(f)); }} />
              <div className="flex flex-col items-start gap-2">
                <div className="flex gap-2"><Button variant="secondary" size="small" leadingIcon={RiImageAddLine} onClick={() => file.current?.click()}>{photo ? "Change photo" : "Add photo"}</Button>{photo && <Button variant="ghost" size="small" onClick={() => setPhoto(null)}>Remove</Button>}</div>
                <p className="text-caption-1-regular text-text-tertiary">JPG, PNG, WebP or GIF · up to 2 MB</p>
              </div>
            </div>
          </Card>

          <Card title="Details" hint="Customers see the name, address and map link.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input label="Name" isRequired placeholder="e.g. Lazimpat Studio" value={name} onChange={setName} className="sm:col-span-2" />
              <Input label="Address" placeholder="Street, area, city" value={address} onChange={setAddress} className="sm:col-span-2" />
              <Input label="Phone" placeholder="98XXXXXXXX" value={phone} onChange={setPhone} leadingAddon={<span className="text-body-medium text-text-secondary">+977</span>} />
              <Input label="Map link" hint="Optional. Sent on the booking confirmation." placeholder="https://maps.google.com/..." value={map} onChange={setMap} />
            </div>
          </Card>

          <Card title="Opening hours" hint="Customers see these when they book." aside={<Chip variant="caption" color="gray">{nOpen} days open</Chip>}>
            <ul className="-my-3">
              {DAYS.map((d, i) => (
                <li key={d} className={cx("flex flex-wrap items-center gap-x-4 gap-y-2 py-3", i > 0 && "border-t border-separator-border")}>
                  <Switch aria-label={`${d} open`} isSelected={open[i]} onChange={(v) => setOpen(open.map((x, j) => (j === i ? v : x)))} />
                  <span className="w-28 text-body-medium text-text-primary">{d}</span>
                  {open[i] ? <><TimeField aria-label="Opens" size="small" className="w-[130px]" defaultValue={new Time(10)} /><span className="text-body-regular text-text-tertiary">to</span><TimeField aria-label="Closes" size="small" className="w-[130px]" defaultValue={new Time(18)} /></>
                    : <span className="text-body-regular text-text-tertiary">Closed</span>}
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <aside className="sticky top-6 hidden w-[280px] shrink-0 self-start xl:block">
          <p className="mb-2 text-caption-1-medium text-text-tertiary">HOW CUSTOMERS SEE IT</p>
          <div className="overflow-hidden rounded-2xl border border-border-table">
            <div className="grid h-[130px] place-items-center bg-background-secondary-default text-foreground-icon-primary">{photo ? <img src={photo} alt="" className="size-full object-cover" /> : <RiMapPinLine className="size-8" />}</div>
            <div className="flex flex-col gap-1.5 p-4">
              <p className="text-body-medium text-text-primary">{name.trim() || "Location name"}</p>
              <p className="flex items-start gap-1.5 text-body-regular text-text-secondary"><RiMapPinLine className="mt-0.5 size-4 shrink-0" />{address.trim() || "Address"}</p>
              {phone && <p className="flex items-center gap-1.5 text-body-regular text-text-secondary"><RiPhoneLine className="size-4 shrink-0" />+977 {phone}</p>}
              <p className="flex items-center gap-1.5 text-body-regular text-text-secondary"><RiTimeLine className="size-4 shrink-0" />{nOpen ? `${nOpen} days a week · 10:00 AM–6:00 PM` : "Hours not set"}</p>
            </div>
          </div>
        </aside>
      </div>

      <div className="mt-6 flex items-center justify-between gap-3 border-t border-separator-border pt-4">
        <p className="text-body-regular text-text-secondary">{ok ? "Ready to create. Everything here can be changed later." : "Add a name to create this location"}</p>
        <div className="flex gap-2"><Button variant="secondary">Cancel</Button><Button disabled={!ok}>Create location</Button></div>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
