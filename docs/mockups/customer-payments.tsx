// PREVIEW ONLY (docs/mockups). Customer profile > Payments tab redrawn with the REAL installed BoardUI parts (Table, Chip, Button, Dropdown,
// Tooltip) in the same shell as the Bookings table. Sample data. Not imported by the app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiMore2Fill, RiPrinterLine, RiEyeLine } from "@remixicon/react";
import { Focusable } from "react-aria-components";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@/components/base/table/table";
import { Tooltip, TooltipTrigger } from "@/components/base/tooltip/tooltip";
import { cx } from "@/utils/cx";

const npr = (n: number) => `NPR ${n.toLocaleString("en-IN")}`;
type Bill = { date: string; names: string; sub: string; total: number; state: "paid" | "due" | "refunded"; amt?: number };
const BILLS: Bill[] = [
  { date: "14 Dec", names: "Hydra Facial, Brow Tint", sub: "Bill BK-20418 · 2 services · Asha Rai", total: 4200, state: "due", amt: 1700 },
  { date: "02 Dec", names: "Hair Colour", sub: "Bill BK-20211 · Sami Rai · Tax invoice 0087", total: 2500, state: "paid" },
  { date: "21 Nov", names: "Brow Threading", sub: "Bill BK-20033 · Tara Gurung", total: 300, state: "refunded", amt: 300 },
];
type Pay = { date: string; what: string; sub: string; type: "pay" | "refund" | "deposit"; amount: number; mode?: string };
const PAYS: Pay[] = [
  { date: "14 Dec", what: "Deposit", sub: "Hydra Facial · 18 Dec visit · BK-20418", type: "deposit", amount: 1000, mode: "eSewa" },
  { date: "02 Dec", what: "Hair Colour", sub: "2 Dec visit · BK-20211", type: "pay", amount: 2500, mode: "Cash" },
  { date: "21 Nov", what: "Refund", sub: "Brow Threading · 21 Nov visit · BK-20033", type: "refund", amount: 300 },
  { date: "21 Nov", what: "Brow Threading", sub: "21 Nov visit · BK-20033", type: "pay", amount: 300, mode: "Cash" },
];
const BILL_CHIP = { paid: ["lime", "Paid"], due: ["yellow", "still to pay"], refunded: ["neutral", "Refunded"] } as const;

function Section({ title, meta, children, footer }: { title: string; meta: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <section className="flex w-full flex-col rounded-2xl border border-border-table pt-2 pb-0">
      <div className="flex flex-col px-3 py-1"><p className="text-body-medium text-text-tertiary">{meta}</p><p className="text-body-medium text-text-primary">{title}</p></div>
      <div className="mt-2">{children}</div>
      {footer}
    </section>
  );
}
function BillMenu() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center justify-end gap-2.5">
      <TooltipTrigger delay={200}><Focusable><Button variant="secondary" iconOnly leadingIcon={RiEyeLine} size="small" aria-label="View bill" /></Focusable><Tooltip size="md">View bill</Tooltip></TooltipTrigger>
      <Dropdown isOpen={open} onOpenChange={setOpen}>
        <DropdownTrigger aria-label="Bill actions" className={cx("relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-button-default bg-background-primary-default text-foreground-icon-primary shadow-xs hover:bg-background-primary-hover", open && "bg-background-primary-active")}><RiMore2Fill className="size-[18px]" aria-hidden /></DropdownTrigger>
        <DropdownPopover aria-label="Bill actions" placement="bottom end" className="w-[220px] p-2">
          <DropdownGroup>{["Print A4 page", "Print receipt (80 mm)", "Send by email", "Copy bill link"].map((l) => <DropdownItem key={l} onSelect={() => setOpen(false)} className="px-2 py-1.5"><span className="truncate text-body-medium text-text-primary">{l}</span></DropdownItem>)}</DropdownGroup>
        </DropdownPopover>
      </Dropdown>
    </div>
  );
}

function Page() {
  const owed = 1700;
  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-5 px-8 py-8">
      <div>
        <p className="text-caption-1-medium text-text-tertiary">PREVIEW · for approval · nothing is wired into the app</p>
        <h1 className="mt-1 text-title-2-medium text-text-primary">Customer profile › Payments tab on the installed BoardUI parts</h1>
        <p className="mt-1 max-w-3xl text-body-regular text-text-secondary">Same shell as the Bookings table: one bordered section per list, caption + count on the left, Chips for status and amount, the row ⋮ menu. Sample data.</p>
      </div>

      <Section meta="Bills" title={`${BILLS.length} bills · ${npr(owed)} still to pay`}>
        <Table aria-label="Bills" size="md" className="min-w-[860px]">
          <TableHeader>
            <TableColumn id="d" isRowHeader className="w-[110px]">Date</TableColumn>
            <TableColumn id="b">Bill</TableColumn>
            <TableColumn id="s" className="w-[170px]">Status</TableColumn>
            <TableColumn id="a" className="w-[130px]">Amount</TableColumn>
            <TableColumn id="x" className="w-[110px] text-end">Actions</TableColumn>
          </TableHeader>
          <TableBody>
            {BILLS.map((b, i) => { const [color] = BILL_CHIP[b.state]; return (
              <TableRow key={i} id={String(i)}>
                <TableCell><span className="whitespace-nowrap text-body-medium text-text-primary">{b.date}</span></TableCell>
                <TableCell><p className="truncate text-body-medium text-text-primary">{b.names}</p><p className="truncate text-caption-1-regular text-text-tertiary">{b.sub}</p></TableCell>
                <TableCell><Chip variant="bold" color={color}>{b.state === "paid" ? "Paid" : b.state === "due" ? `${npr(b.amt!)} still to pay` : `Refunded ${npr(b.amt!)}`}</Chip></TableCell>
                <TableCell><Chip variant="subtle" color="gray">{npr(b.total)}</Chip></TableCell>
                <TableCell><BillMenu /></TableCell>
              </TableRow>); })}
          </TableBody>
        </Table>
      </Section>

      <Section meta="Payments" title={`Paid ${npr(2500)} after refunds · ${PAYS.length} entries`}>
        <Table aria-label="Payments" size="md" className="min-w-[860px]">
          <TableHeader>
            <TableColumn id="d" isRowHeader className="w-[110px]">Date</TableColumn>
            <TableColumn id="w">Payment</TableColumn>
            <TableColumn id="m" className="w-[170px]">Method</TableColumn>
            <TableColumn id="a" className="w-[130px]">Amount</TableColumn>
          </TableHeader>
          <TableBody>
            {PAYS.map((p, i) => (
              <TableRow key={i} id={String(i)}>
                <TableCell><span className="whitespace-nowrap text-body-medium text-text-primary">{p.date}</span></TableCell>
                <TableCell><p className="truncate text-body-medium text-text-primary">{p.what}</p><p className="truncate text-caption-1-regular text-text-tertiary">{p.sub}</p></TableCell>
                <TableCell>{p.type === "refund" ? <span className="text-body-medium text-text-tertiary">—</span> : <Chip variant="bold" color="neutral">{p.mode}</Chip>}</TableCell>
                <TableCell>{p.type === "refund" ? <Chip variant="subtle" color="rose">− {npr(p.amount)}</Chip> : <Chip variant="subtle" color="gray">{npr(p.amount)}</Chip>}</TableCell>
              </TableRow>))}
          </TableBody>
        </Table>
      </Section>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
