// The left panel of Customer messages: new / search / filter buttons, Open·Closed·All, and the grouped list.
import { RiAddLine, RiFilter3Line, RiSearchLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { ConvoList, CHANNELS, type Channel, type Convo } from "./MessagesParts";
import type { ReactNode } from "react";
import { cx } from "@/utils/cx";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";

export type Filters = { status: "open" | "closed" | "all"; channel: Channel | "all"; search: string };

export function MessagesList({ rows, on, onPick, filters, setFilters, className, footer }: { rows: Convo[] | null; on?: string; onPick: (id: string) => void; filters: Filters; setFilters: (f: Filters) => void; className?: string; footer?: ReactNode }) {
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const { status: tab, channel: site, search: q } = filters;
  return (
    <section className={cx("flex min-h-0 w-[300px] shrink-0 flex-col gap-2 rounded-[20px] border border-separator-border bg-background-primary-default p-2.5 max-lg:w-full max-lg:flex-1", className)}>
      <div className="flex items-center gap-2">
        <label className="flex h-8 min-w-0 flex-[2] items-center gap-1.5 rounded-full border border-border-button-default bg-background-primary-default px-2.5 text-text-secondary focus-within:border-primary"><RiSearchLine className="size-4 shrink-0" aria-hidden /><input aria-label="Search messages" value={q} onChange={(e) => set({ search: e.target.value })} placeholder="Search" className="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-regular text-text-primary shadow-none outline-none placeholder:text-text-tertiary" /></label>
        <Dropdown>
          <DropdownTrigger aria-label="Filter by site" className={cx("grid h-8 flex-1 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-primary-hover", site !== "all" && "border-primary text-primary")}><RiFilter3Line className="size-4" aria-hidden /></DropdownTrigger>
          <DropdownPopover aria-label="Filter by site" placement="bottom start" className="w-[200px] p-2"><DropdownGroup>
            {(["all", ...Object.keys(CHANNELS)] as (Channel | "all")[]).map((s) => { const I = s === "all" ? null : CHANNELS[s].icon; return <DropdownItem key={s} onSelect={() => set({ channel: s })} className="px-2 py-1.5"><span className={cx("flex items-center gap-2 text-body-medium", site === s ? "text-primary" : "text-text-primary")}>{I && <I className="size-4" aria-hidden />}{s === "all" ? "All sites" : CHANNELS[s].label}</span></DropdownItem>; })}
          </DropdownGroup></DropdownPopover>
        </Dropdown>
        {import.meta.env.DEV && <Button size="small" iconOnly leadingIcon={RiAddLine} aria-label="New message" className="h-8 w-12 shrink-0 rounded-full" />}
      </div>
      <SegmentedControl selectedKeys={[tab]} onSelectionChange={(k) => { const v = [...k][0]; if (v) set({ status: String(v) as Filters["status"] }); }} aria-label="Show" className="flex w-full">
        <SegmentedControlItem id="open" className="flex-1 !text-body-medium">Open</SegmentedControlItem>
        <SegmentedControlItem id="closed" className="flex-1 !text-body-medium">Closed</SegmentedControlItem>
        <SegmentedControlItem id="all" className="flex-1 !text-body-medium">All</SegmentedControlItem>
      </SegmentedControl>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">{rows ? <ConvoList rows={rows} on={on} onPick={onPick} /> : <p className="px-2.5 py-3 text-body-regular text-text-secondary">Loading…</p>}</div>
      {footer}
    </section>
  );
}
