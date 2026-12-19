// PREVIEW ONLY (docs/mockups). The customer-messages inbox as its own page. Shares its parts with the Assistant workspace preview (inboxParts.tsx). Sample data. Not imported by the app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiFilter3Line, RiAddLine, RiSearchLine, RiArrowDownSLine, RiChat3Line } from "@remixicon/react";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { cx } from "@/utils/cx";
import { AppShellMock } from "./AppShellMock";
import { ConvoList, CONVOS, Thread, Side } from "./inboxParts";

const Pill = ({ icon: I, label, primary }: { icon: typeof RiSearchLine; label: string; primary?: boolean }) => (
  <button type="button" aria-label={label} className={cx("grid h-10 place-items-center rounded-full", primary ? "w-12 shrink-0 bg-primary text-white hover:opacity-90" : "flex-1 bg-background-tertiary-default text-text-secondary hover:bg-background-primary-active")}><I className="size-[18px]" aria-hidden /></button>
);

function List({ on, setOn }: { on: string; setOn: (id: string) => void }) {
  const [tab, setTab] = useState("open");
  return (
    <section className="flex w-[300px] shrink-0 flex-col gap-3 rounded-[20px] bg-background-secondary-default p-2.5">
      <div className="flex gap-2"><Pill icon={RiSearchLine} label="Search messages" /><Pill icon={RiFilter3Line} label="Filter by site" /><Pill icon={RiAddLine} label="New message" primary /></div>
      <SegmentedControl selectedKeys={[tab]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setTab(String(v)); }} aria-label="Show">
        <SegmentedControlItem id="open">Open <span className="ms-1 text-text-tertiary">19</span></SegmentedControlItem>
        <SegmentedControlItem id="closed">Closed</SegmentedControlItem>
        <SegmentedControlItem id="all">All</SegmentedControlItem>
      </SegmentedControl>
      <div className="-mx-0.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        <ConvoList on={on} onPick={setOn} />
      </div>
      <div className="flex items-center gap-2 rounded-2xl bg-background-tertiary-default p-2.5"><span className="grid size-8 place-items-center rounded-full bg-background-primary-default text-text-secondary"><RiChat3Line className="size-4" aria-hidden /></span><span className="min-w-0 flex-1"><b className="block truncate text-body-medium text-text-primary">All branches</b><span className="block truncate text-caption-1-regular text-text-tertiary">4 sites connected</span></span><RiArrowDownSLine className="size-4 text-text-tertiary" aria-hidden /></div>
    </section>
  );
}

function Inbox() {
  const [on, setOn] = useState("1");
  const c = CONVOS.find((x) => x.id === on)!;
  return <div style={{ height: "calc(100vh - 16px)", minHeight: 760 }} className="flex gap-2.5 bg-white p-2.5"><List on={on} setOn={setOn} /><Thread c={c} /><Side c={c} /></div>;
}

createRoot(document.getElementById("root")!).render(<AppShellMock active="Inbox"><Inbox /></AppShellMock>);
