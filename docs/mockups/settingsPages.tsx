// PREVIEW ONLY. The three Payments pages, with only the fields and actions the real panels have. Sample data.
import { useState } from "react";
import { RiAddLine, RiBankLine, RiBankCardLine, RiCheckLine, RiMoneyDollarCircleLine, RiMore2Fill, RiQrCodeLine, RiSmartphoneLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { Input } from "@/components/base/input/input";
import { Select, SelectItem } from "@/components/base/select/select";
import { Switch } from "@/components/base/switch/switch";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@/components/base/table/table";
import { cx } from "@/utils/cx";

// yellow is one of the status colours this repo's theme lacks; defined in settings-menu.html for the preview.
export const card = "rounded-2xl border border-border-button-default bg-background-primary-default";

export function Menu({ label, items }: { label: string; items: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <DropdownTrigger aria-label={`Actions for ${label}`} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-foreground-icon-secondary hover:bg-background-secondary-default"><RiMore2Fill className="size-[18px]" aria-hidden /></DropdownTrigger>
      <DropdownPopover aria-label={`Actions for ${label}`} placement="bottom end" className="w-44 p-2"><DropdownGroup>{items.map((i) => <DropdownItem key={i} onSelect={() => setOpen(false)} className="px-2 py-1.5"><span className="text-body-medium text-text-primary">{i}</span></DropdownItem>)}</DropdownGroup></DropdownPopover>
    </Dropdown>
  );
}

export const Toolbar = ({ text, action }: { text: string; action?: string }) => (
  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
    <p className="text-body-regular text-text-secondary">{text}</p>
    {action && <Button size="small" leadingIcon={RiAddLine} className="shrink-0 self-start">{action}</Button>}
  </div>
);

/* ---------- Payment Methods: list with QR tiles + a live "at checkout" preview ---------- */
type Method = { name: string; icon: typeof RiBankCardLine; subs?: [string, boolean][] };
const METHODS: Method[] = [
  { name: "Cash", icon: RiMoneyDollarCircleLine },
  { name: "Card", icon: RiBankCardLine },
  { name: "Mobile Banking", icon: RiSmartphoneLine, subs: [["Fonepay", true], ["eSewa", true], ["Khalti", false]] },
  { name: "Cheque", icon: RiBankLine },
];

const QrTile = ({ name, has }: { name: string; has: boolean }) => (
  <li className={cx("flex items-center gap-3 rounded-xl border p-2.5", has ? "border-border-button-default bg-background-primary-default" : "border-dashed border-border-button-default")}>
    <span className={cx("flex size-12 shrink-0 items-center justify-center rounded-lg", has ? "border border-border-button-default bg-background-primary-default" : "bg-background-secondary-default")}>
      <RiQrCodeLine className={cx("size-8", has ? "text-foreground-icon-primary" : "text-foreground-icon-tertiary")} aria-hidden />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-body-medium text-text-primary">{name}</span>
      {has ? <span className="flex items-center gap-1 text-caption-1-medium text-text-secondary"><RiCheckLine className="size-3.5" aria-hidden />QR added</span>
        : <button type="button" className="text-caption-1-medium text-accent-600 hover:underline">Add QR</button>}
    </span>
    {has && <Menu label={`${name} QR`} items={["Replace QR", "Remove QR"]} />}
  </li>
);

function Checkout() {
  const [method, setMethod] = useState("Mobile Banking");
  const [sub, setSub] = useState("Fonepay");
  const subs = METHODS.find((m) => m.name === method)?.subs;
  const has = subs?.find(([n]) => n === sub)?.[1];
  const pill = (on: boolean) => cx("rounded-full border px-3 py-1 text-caption-1-medium", on ? "border-accent-600 bg-accent-50 text-accent-700" : "border-border-button-default bg-background-primary-default text-text-primary");
  return (
    <aside aria-label="Checkout preview" className={cx(card, "p-3 xl:sticky xl:top-3")}>
      <p className="mb-2 text-caption-1-medium text-text-secondary">What staff see at checkout</p>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1.5">{METHODS.map((m) => <button key={m.name} type="button" aria-pressed={m.name === method} onClick={() => setMethod(m.name)} className={pill(m.name === method)}>{m.name}</button>)}</div>
        {subs && <>
          <div className="flex flex-wrap gap-1.5 border-t border-separator-border pt-3">{subs.map(([n]) => <button key={n} type="button" aria-pressed={n === sub} onClick={() => setSub(n)} className={pill(n === sub)}>{n}</button>)}</div>
          <div className="mx-auto flex aspect-square w-full max-w-60 flex-col items-center justify-center gap-2 rounded-xl border border-border-button-default">
            <RiQrCodeLine className={cx(has ? "size-32 text-foreground-icon-primary" : "size-10 text-foreground-icon-tertiary")} aria-hidden />
            <p className="text-caption-1-medium text-text-secondary">{has ? `${sub} QR` : `No QR for ${sub} yet`}</p>
          </div>
        </>}
      </div>
    </aside>
  );
}

function Methods() {
  return (
    <>
      <Toolbar text="How guests can pay. These are offered when recording a booking payment." action="Add method" />
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
        <ul className="flex flex-col gap-2">
          {METHODS.map(({ name, icon: I, subs }) => {
            const missing = subs?.filter(([, h]) => !h).length ?? 0;
            return (
              <li key={name} className={card}>
                <div className="flex items-center gap-3 p-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-50"><I className="size-5 text-accent-700" aria-hidden /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-body-medium text-text-primary">{name}{missing > 0 && <Chip color="yellow" variant="caption">{missing} QR missing</Chip>}</span>
                    {subs && <span className="block text-caption-1-medium text-text-secondary">{subs.length} options</span>}
                  </span>
                  <Menu label={name} items={["Edit", "Delete"]} />
                </div>
                {subs && <ul className="grid gap-2 border-t border-separator-border p-3 sm:grid-cols-2 2xl:grid-cols-3">{subs.map(([n, h]) => <QrTile key={n} name={n} has={h} />)}</ul>}
              </li>
            );
          })}
        </ul>
        <Checkout />
      </div>
    </>
  );
}

/* ---------- Billing: status first, then titled sections, live invoice header beside ---------- */
const Section = ({ title, help, children }: { title: string; help: string; children: React.ReactNode }) => (
  <section className="@container p-4 md:p-5"><div className="grid gap-3 @xl:grid-cols-[170px_minmax(0,1fr)] @xl:gap-6">
    <div><h3 className="text-body-medium text-text-primary">{title}</h3><p className="text-caption-1-medium text-text-secondary">{help}</p></div>
    <div className="@container"><div className="grid gap-3 @sm:grid-cols-2">{children}</div></div>
  </div></section>
);

function Billing() {
  const [f, setF] = useState({ legal: "Nuad Thai Spa Pvt. Ltd.", pan: "", address: "Lazimpat, Kathmandu", phone: "01-4000000", email: "hello@example.com" });
  const [on, setOn] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const missing = [!f.legal && "legal name", f.pan.length !== 9 && "PAN", !f.address && "address"].filter(Boolean);
  return (
    <>
      <div className={cx(card, "flex items-center gap-3 p-4")}>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-body-medium text-text-primary">Tax invoices <Chip color={on ? "lime" : "soft"} variant="caption">{on ? "On" : "Off"}</Chip></p>
          <p className="text-caption-1-medium text-text-secondary">{missing.length ? `To turn on, fill in: ${missing.join(", ")}` : "Staff can print an invoice when this is on."}</p>
        </div>
        <Switch aria-label="Enable billing (tax invoices)" isSelected={on} onChange={setOn} />
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
        <div className={cx(card, "divide-y divide-separator-border")}>
          <Section title="Company" help="Printed on every invoice.">
            <Input label="Legal name" value={f.legal} onChange={set("legal")} className="@sm:col-span-2" />
            <Input label="PAN / VAT number" placeholder="9-digit PAN" value={f.pan} onChange={(v) => set("pan")(v.replace(/\D/g, "").slice(0, 9))} />
            <Input label="Phone" value={f.phone} onChange={set("phone")} />
            <Input label="Registered address" value={f.address} onChange={set("address")} />
            <Input label="Email" type="email" value={f.email} onChange={set("email")} />
          </Section>
          <Section title="Tax" help="Choose a tax mode before invoices can be issued.">
            <Select label="Tax mode" placeholder="Choose a tax mode" className="@sm:col-span-2" triggerClassName="w-full justify-between">
              <SelectItem id="inclusive" textValue="Prices include VAT">Prices include VAT (shown separately)</SelectItem>
              <SelectItem id="none" textValue="No VAT">No VAT (no tax line)</SelectItem>
            </Select>
            <Input label="VAT rate (%)" type="number" defaultValue="13" />
            <Input label="Invoice prefix (optional)" placeholder="Defaults to the fiscal year" />
          </Section>
          <Section title="Footer" help="Optional line at the bottom.">
            <Input aria-label="Footer text" placeholder="e.g. Thank you for visiting. See you again soon!" className="@sm:col-span-2" />
          </Section>
          <div className="flex justify-end gap-2 p-3"><Button variant="ghost" size="small">Cancel</Button><Button size="small" leadingIcon={RiCheckLine}>Save billing</Button></div>
        </div>
        <aside aria-label="Invoice header preview" className={cx(card, "p-3 xl:sticky xl:top-3")}>
          <p className="mb-2 text-caption-1-medium text-text-secondary">Invoice header preview</p>
          <div className="border-t border-separator-border px-1 pt-3 text-center text-caption-1-medium text-text-secondary">
            <p className="text-body-medium text-text-primary">{f.legal || "[Legal name]"}</p>
            <p>{f.address || "[Registered address]"}</p><p>{f.phone || "[Phone]"}</p><p>{f.email || "[Email]"}</p><p>PAN: {f.pan || "[PAN]"}</p>
          </div>
        </aside>
      </div>
    </>
  );
}

/* ---------- Reward Catalog: a plain table with a status chip and one row menu ---------- */
const REWARDS = [["Gift voucher 500", "NPR 500", true], ["Gift voucher 1,000", "NPR 1,000", true], ["Free head massage", "—", false]] as const;

function Rewards() {
  return (
    <>
      <Toolbar text="Gift vouchers staff can pick when logging a referral. Wallet rewards don't need an entry." action="Add gift voucher" />
      <div className={cx(card, "overflow-hidden")}>
        <Table aria-label="Gift vouchers">
          <TableHeader><TableColumn id="name" isRowHeader>Name</TableColumn><TableColumn id="value">Value</TableColumn><TableColumn id="status">Status</TableColumn><TableColumn id="act"><span className="sr-only">Actions</span></TableColumn></TableHeader>
          <TableBody>{REWARDS.map(([n, v, a]) => (
            <TableRow key={n} id={n}>
              <TableCell>{n}</TableCell><TableCell className="tabular-nums">{v}</TableCell>
              <TableCell><Chip color={a ? "lime" : "soft"} variant="caption">{a ? "Active" : "Inactive"}</Chip></TableCell>
              <TableCell className="text-end"><Menu label={n} items={["Edit", a ? "Make inactive" : "Make active", "Delete"]} /></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      </div>
    </>
  );
}

export const PAGES: Record<string, () => React.ReactNode> = { "Payment Methods": Methods, Billing, "Reward Catalog": Rewards };
