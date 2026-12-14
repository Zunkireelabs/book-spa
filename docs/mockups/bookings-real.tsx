// PREVIEW ONLY (docs/mockups). Renders the REAL installed BoardUI parts (Table, Chip, Avatar, Checkbox, Button, Select, Pagination,
// SegmentedControl, InputBase, Tooltip, Dropdown) through @tanstack/react-table, laid out exactly like components/application/data-table,
// with the Bookings columns and sample rows. Not imported by the app.
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { RiEditLine, RiMore2Fill, RiSearchLine } from "@remixicon/react";
import { Focusable } from "react-aria-components";
import { flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable } from "@tanstack/react-table";
import type { ColumnDef, PaginationState, SortingState } from "@tanstack/react-table";
import { Avatar } from "@/components/base/avatar/avatar";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { InputBase } from "@/components/base/input/input";
import { Pagination } from "@/components/base/pagination/pagination";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Select, SelectItem } from "@/components/base/select/select";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@/components/base/table/table";
import type { TableSize } from "@/components/base/table/table";
import { Tooltip, TooltipTrigger } from "@/components/base/tooltip/tooltip";
import { ChevronSortDown } from "@/components/foundations/icons/chevrons";
import { cx } from "@/utils/cx";

type Booking = { id: string; time: string; mins: number; ts: number; customer: string; phone: string; service: string; details: string; staff: string; status: "Pending" | "Confirmed" | "In-Progress" | "Completed"; late: number; amount: number };

const STAFF = ["QC Demo Asha", "Sami Rai", "Tara Gurung"];
const SERVICES = ["Brow Tint", "Brow Threading", "Hydra Facial", "Hair Colour"];
const STATUS: Booking["status"][] = ["Pending", "Pending", "Confirmed", "Pending", "In-Progress", "Completed"];
const fmt = (m: number) => { const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0"); return `${((h + 11) % 12) + 1}:${mm}${h < 12 ? "am" : "pm"}`; };
const BOOKINGS: Booking[] = Array.from({ length: 31 }, (_, i) => {
  const start = 9 * 60 + 35 + i * 27;
  const now = 15 * 60 + 22;
  return { id: String(i), time: fmt(start), mins: [10, 20, 30, 45][i % 4], ts: start, customer: i % 5 === 0 ? "Qc Scenario" : ["Aarya Pandit", "Anita Karki", "Arjun Kumar", "Pranjal KC", "Prasu Karki"][i % 5], phone: `+977 98${i % 10}-110-0${100 + i}`,
    service: SERVICES[i % SERVICES.length], details: i % 3 === 0 ? "2 services" : "", staff: STAFF[i % 3], status: STATUS[i % STATUS.length], late: now - start, amount: [300, 500, 900, 2500][i % 4] };
});
const lateText = (m: number) => (m <= 0 ? "—" : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);
const STATUS_COLOR = { Pending: "yellow", Confirmed: "cyan", "In-Progress": "lime", Completed: "neutral" } as const;
const initialsOf = (n: string) => n.split(" ").slice(0, 2).map((p) => p[0]).join("").toUpperCase();

function SortChevron({ dir }: { dir: false | "asc" | "desc" }) {
  return <ChevronSortDown className={cx("size-6 shrink-0 transition-[transform,color] duration-150", dir === "asc" && "rotate-180", dir ? "text-text-secondary" : "text-text-tertiary")} />;
}
function RowAction({ icon, label }: { icon: typeof RiEditLine; label: string }) {
  return (
    <TooltipTrigger delay={200}>
      <Focusable><Button variant="secondary" iconOnly leadingIcon={icon} size="small" aria-label={label} /></Focusable>
      <Tooltip size="md">{label}</Tooltip>
    </TooltipTrigger>
  );
}
function RowMore({ name }: { name: string }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Dropdown isOpen={isOpen} onOpenChange={setIsOpen}>
      <TooltipTrigger delay={200}>
        <DropdownTrigger aria-label={`More actions for ${name}`} className={cx("relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-button-default bg-background-primary-default text-foreground-icon-primary shadow-xs transition-[background-color,border-color] duration-150 hover:border-border-button-hover hover:bg-background-primary-hover", isOpen && "border-border-button-active bg-background-primary-active")}>
          <RiMore2Fill className="size-[18px] shrink-0" aria-hidden />
        </DropdownTrigger>
        <Tooltip size="md">More actions</Tooltip>
      </TooltipTrigger>
      <DropdownPopover aria-label={`More actions for ${name}`} placement="bottom end" className="w-[220px] p-2">
        <DropdownGroup>
          {["Open booking", "Check in", "Collect payment", "Cancel booking"].map((l) => (
            <DropdownItem key={l} onSelect={() => setIsOpen(false)} className="px-2 py-1.5"><span className="truncate text-body-medium text-text-primary">{l}</span></DropdownItem>
          ))}
        </DropdownGroup>
      </DropdownPopover>
    </Dropdown>
  );
}

function BookingsDataTable({ size, pageSize = 8 }: { size: TableSize; pageSize?: number }) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "ts", desc: false }]);
  const [rowSelection, setRowSelection] = useState<Record<string, boolean>>({ "1": true, "4": true });
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize });
  const [staff, setStaff] = useState("all");
  const [service, setService] = useState("all");
  const [query, setQuery] = useState("");
  const avatarSize = size === "sm" ? "xs" : "sm";
  const data = useMemo(() => {
    const q = query.trim().toLowerCase();
    return BOOKINGS.filter((b) => (staff === "all" || b.staff === staff) && (service === "all" || b.service === service) && (q === "" || `${b.customer} ${b.phone}`.toLowerCase().includes(q)));
  }, [staff, service, query]);

  const columns = useMemo<ColumnDef<Booking>[]>(() => [
    { accessorKey: "ts", header: "Time", cell: ({ row }) => (
      <div className="flex min-w-0 items-center gap-2">
        <Checkbox slot={null} aria-label={`Select ${row.original.customer}`} isSelected={row.getIsSelected()} onChange={(v) => row.toggleSelected(!!v)} />
        <span className="whitespace-nowrap text-body-medium text-text-primary">{row.original.time} <span className="text-text-tertiary">{row.original.mins}m</span></span>
      </div>) },
    { accessorKey: "customer", header: "Customer", cell: ({ row }) => (
      <div className="flex min-w-0 items-center gap-2">
        <Avatar size={avatarSize} color="neutral" initials={initialsOf(row.original.customer)} />
        <div className="min-w-0"><p className="truncate text-body-medium text-text-primary">{row.original.customer}</p>{size === "md" && <p className="truncate text-caption-1-regular text-text-tertiary">{row.original.phone}</p>}</div>
      </div>) },
    { id: "service", enableSorting: false, header: "Service", cell: ({ row }) => <span className="text-body-medium text-text-primary">{row.original.service}</span> },
    { id: "details", enableSorting: false, header: "Details", cell: ({ row }) => <span className="text-body-medium text-text-secondary">{row.original.details || "—"}</span> },
    { id: "staff", enableSorting: false, header: "Staff", cell: ({ row }) => (
      <div className="flex items-center gap-2"><Avatar size="xs" color="neutral" initials={initialsOf(row.original.staff)} /><span className="truncate text-body-medium text-text-primary">{row.original.staff}</span></div>) },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Chip variant={size === "sm" ? "caption" : "bold"} color={STATUS_COLOR[row.original.status]}>{row.original.status}</Chip> },
    { accessorKey: "late", header: "Late", cell: ({ row }) => <span className={cx("whitespace-nowrap text-body-medium", row.original.late > 0 ? "text-status-orange-text" : "text-text-tertiary")}>{lateText(row.original.late)}</span> },
    { accessorKey: "amount", header: "Amount", cell: ({ row }) => <Chip variant={size === "sm" ? "caption" : "subtle"} color="gray">NPR {row.original.amount.toLocaleString()}</Chip> },
    { id: "actions", enableSorting: false, header: "Actions", cell: ({ row }) => (
      <div className="flex items-center justify-end gap-2.5"><RowAction icon={RiEditLine} label="Edit" /><RowMore name={row.original.customer} /></div>) },
  ], [avatarSize, size]);

  const table = useReactTable({ data, columns, getRowId: (r) => r.id, state: { sorting, rowSelection, pagination }, onSortingChange: setSorting, onRowSelectionChange: setRowSelection, onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(), enableRowSelection: true });
  const headers = table.getHeaderGroups()[0].headers;
  const rows = table.getRowModel().rows;
  const totalPages = table.getPageCount();
  const W: Record<string, string> = { ts: "w-[150px]", customer: "w-[230px]", service: "w-[160px]", details: "w-[120px]", staff: "w-[170px]", status: "w-[120px]", late: "w-[90px]", amount: "w-[130px]", actions: "w-[110px]" };
  const reset = () => table.setPageIndex(0);

  return (
    <section className={cx("flex w-full flex-col rounded-2xl border border-border-table pt-2", totalPages > 1 ? "pb-3" : "pb-0")}>
      <div className="flex w-full flex-col items-start gap-3 px-3 py-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col justify-center">
          <p className="text-body-medium whitespace-nowrap text-text-tertiary">Today · Mon 14 Dec</p>
          <p className="text-body-medium whitespace-nowrap text-text-primary">{data.length} bookings</p>
        </div>
        <div className="flex items-center gap-2.5 sm:flex-wrap sm:justify-end">
          <Select aria-label="Filter by staff" className="shrink-0" popoverClassName="min-w-40" selectedKey={staff} onSelectionChange={(k) => { setStaff(String(k)); reset(); }}>
            <SelectItem id="all" textValue="All staff">All staff</SelectItem>
            {STAFF.map((s) => <SelectItem key={s} id={s} textValue={s}>{s}</SelectItem>)}
          </Select>
          <Select aria-label="Filter by service" className="shrink-0" popoverClassName="min-w-40" selectedKey={service} onSelectionChange={(k) => { setService(String(k)); reset(); }}>
            <SelectItem id="all" textValue="All services">All services</SelectItem>
            {SERVICES.map((s) => <SelectItem key={s} id={s} textValue={s}>{s}</SelectItem>)}
          </Select>
          <InputBase aria-label="Search bookings" placeholder="Search name, phone" leadingIcon={RiSearchLine} value={query} onChange={(e) => { setQuery(e.target.value); reset(); }}
            fieldClassName="min-w-[153px] flex-1 rounded-full bg-background-secondary-default sm:w-[200px] sm:min-w-0 sm:flex-none" className="text-body-medium" />
        </div>
      </div>
      <div className="mt-2">
        <Table aria-label="Bookings" size={size} selectionMode="none" className="min-w-[1000px]">
          <TableHeader>
            {headers.map((h) => {
              const id = h.column.id, canSort = h.column.getCanSort();
              const label = flexRender(h.column.columnDef.header, h.getContext());
              return (
                <TableColumn key={h.id} id={h.id} isRowHeader={id === "ts"} className={cx(W[id], id === "actions" && "text-end")}>
                  {id === "ts" ? (
                    <div className="flex items-center gap-2">
                      <Checkbox slot={null} aria-label="Select all bookings on this page" isSelected={table.getIsAllPageRowsSelected()} isIndeterminate={table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()} onChange={(v) => table.toggleAllPageRowsSelected(!!v)} />
                      <button type="button" onClick={h.column.getToggleSortingHandler()} className="flex cursor-pointer items-center gap-0.5">{label}<SortChevron dir={h.column.getIsSorted()} /></button>
                    </div>
                  ) : canSort ? (
                    <button type="button" onClick={h.column.getToggleSortingHandler()} className="flex cursor-pointer items-center gap-0.5">{label}<SortChevron dir={h.column.getIsSorted()} /></button>
                  ) : label}
                </TableColumn>
              );
            })}
          </TableHeader>
          <TableBody renderEmptyState={() => <div className="flex h-40 items-center justify-center text-body-medium text-text-tertiary">No bookings match your filters.</div>}>
            {rows.map((row) => (
              <TableRow key={row.id} id={row.id} style={row.getIsSelected() ? { backgroundColor: "var(--color-background-secondary-default)" } : undefined}>
                {row.getVisibleCells().map((cell) => <TableCell key={cell.id} className={W[cell.column.id]}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {totalPages > 1 && (
        <div className="border-t border-separator-border px-3 pt-3">
          <Pagination page={pagination.pageIndex + 1} totalPages={totalPages} onChange={(p) => table.setPageIndex(p - 1)} />
        </div>
      )}
    </section>
  );
}

function Page() {
  const [size, setSize] = useState<TableSize>("md");
  return (
    <div className="mx-auto flex max-w-[1180px] flex-col items-center gap-5 px-8 py-8">
      <div className="w-full">
        <p className="text-caption-1-medium text-text-tertiary">PREVIEW · for approval · nothing is wired into the app</p>
        <h1 className="mt-1 text-title-2-medium text-text-primary">Bookings on the installed BoardUI Data Table</h1>
        <p className="mt-1 max-w-3xl text-body-regular text-text-secondary">This page renders the real installed components (Table, Chip, Avatar, Checkbox, Select, Pagination, Dropdown, Tooltip, SegmentedControl) through @tanstack/react-table, so sorting, selection, filters, search, paging, the row menu and the density switch all work. Rows are sample data.</p>
      </div>
      <BookingsDataTable size={size} />
      <SegmentedControl aria-label="Table density" selectedKeys={new Set([size])} onSelectionChange={(keys) => { const n = [...keys][0]; if (n) setSize(n as TableSize); }}>
        <SegmentedControlItem id="md">Normal</SegmentedControlItem>
        <SegmentedControlItem id="sm">Compact</SegmentedControlItem>
      </SegmentedControl>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
