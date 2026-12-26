// PREVIEW ONLY (docs/mockups). Settings: 7 menu entries + tabs + "find a setting", on the installed BoardUI parts (Tabs, SearchField, Switch, Button). Sample data. Not imported by the app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiArrowLeftSLine, RiArrowRightSLine, RiBankCardLine, RiCalendarLine, RiHistoryLine, RiMapPinLine, RiNotification3Line, RiSparklingLine, RiShieldCheckLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { SearchField } from "@/components/base/search-field/search-field";
import { Tab, TabList, Tabs } from "@/components/base/tabs/tabs";
import { cx } from "@/utils/cx";
import { AppShellMock } from "./AppShellMock";
import { PAGES } from "./settingsPages";
import { MORE } from "./settingsPagesMore";

const GROUPS = [
  { title: "Services", icon: RiSparklingLine, pages: ["Services", "Categories", "Price Tiers"] },
  { title: "Locations", icon: RiMapPinLine, pages: ["Locations", "Rooms"] },
  { title: "Payments", icon: RiBankCardLine, pages: ["Payment Methods", "Billing", "Reward Catalog"] },
  { title: "Booking", icon: RiCalendarLine, pages: ["Booking Settings", "Calendar Settings", "Closed Dates", "Business Profile"] },
  { title: "Team", icon: RiShieldCheckLine, pages: ["Roles & access", "Attendance"] },
  { title: "Notifications", icon: RiNotification3Line, pages: ["Notifications"] },
  { title: "Audit log", icon: RiHistoryLine, pages: ["Audit Log"] },
];
type Group = (typeof GROUPS)[number];
// Short tab labels: the group title already says "Booking", and four long names do not fit a phone.
const SHORT: Record<string, string> = { "Booking Settings": "Rules", "Calendar Settings": "Calendar", "Closed Dates": "Closed dates", "Business Profile": "Profile" };

const IconBox = ({ group, on }: { group: Group; on?: boolean }) => (
  <span className={cx("flex size-8 shrink-0 items-center justify-center rounded-lg", on ? "bg-accent-600 text-white" : "bg-background-secondary-default text-foreground-icon-primary")}><group.icon className="size-[18px]" aria-hidden /></span>
);

function Body({ page }: { page: string }) {
  const Page = PAGES[page] ?? MORE[page];
  return Page ? <Page key={page} /> : <p className="rounded-2xl border border-border-button-default p-8 text-center text-body-regular text-text-secondary">{page}: not redesigned in this preview yet.</p>;
}

function Preview() {
  const [page, setPage] = useState(new URLSearchParams(location.search).get("page") || "Payment Methods") // ?page= opens any page directly;
  const [list, setList] = useState(false); // phone only: the menu as its own screen
  const [q, setQ] = useState("");
  const group = GROUPS.find((g) => g.pages.includes(page))!;
  const open = (p: string) => { setPage(p); setQ(""); setList(false); };
  const hits = q.trim() ? GROUPS.flatMap((g) => g.pages.filter((p) => `${g.title} ${p}`.toLowerCase().includes(q.trim().toLowerCase())).map((p) => ({ g, p }))) : null;

  return (
    <AppShellMock active="Settings">
      <div className="flex min-h-[calc(100vh-16px)]">
        <aside className={cx("w-full shrink-0 flex-col gap-3 border-separator-border p-3 lg:flex lg:w-64 lg:border-e", list ? "flex" : "hidden")}>
          <h1 className="px-2 pt-1 text-title-2-medium text-text-primary">Settings</h1>
          <SearchField aria-label="Find a setting" placeholder="Find a setting" size="small" value={q} onChange={setQ} />
          <nav aria-label="Settings" className="flex flex-col gap-1">
            {hits ? (hits.length ? hits.map(({ g, p }) => (
              <button key={p} type="button" onClick={() => open(p)} className="flex items-center gap-3 rounded-xl p-2 text-start hover:bg-background-secondary-default">
                <IconBox group={g} />
                <span className="min-w-0"><span className="block truncate text-body-medium text-text-primary">{p}</span><span className="block text-caption-1-medium text-text-tertiary">{g.title}</span></span>
              </button>
            )) : <p className="px-2 py-3 text-body-regular text-text-secondary">Nothing matches "{q}".</p>) : GROUPS.map((g) => {
              const on = g === group;
              return (
                <button key={g.title} type="button" aria-current={on ? "page" : undefined} onClick={() => open(on ? page : g.pages[0])} className={cx("flex items-center gap-3 rounded-xl p-2 text-start", on ? "lg:bg-accent-50" : "hover:bg-background-secondary-default")}>
                  <IconBox group={g} on={on} />
                  <span className="min-w-0 flex-1">
                    <span className={cx("block text-body-medium", on ? "text-accent-700" : "text-text-primary")}>{g.title}</span>
                    {g.pages.length > 1 && <span className="block truncate text-caption-1-medium text-text-tertiary lg:hidden">{g.pages.join(" · ")}</span>}
                  </span>
                  <RiArrowRightSLine className="size-5 text-foreground-icon-tertiary lg:hidden" aria-hidden />
                </button>
              );
            })}
          </nav>
        </aside>

        <section className={cx("min-w-0 flex-1 flex-col gap-4 p-4 lg:flex lg:px-8 lg:py-5", list ? "hidden" : "flex")}>
          <Button variant="ghost" size="small" leadingIcon={RiArrowLeftSLine} onClick={() => setList(true)} className="self-start lg:hidden">Settings</Button>
          <div className="flex w-full max-w-5xl flex-col gap-4">
            <h2 className="text-title-1-medium text-text-primary">{group.title}</h2>
            {group.pages.length > 1 && (
              <div className="overflow-x-auto border-b border-separator-border">
                <Tabs selectedKey={page} onSelectionChange={(k) => setPage(String(k))}>
                  <TabList aria-label={group.title}>{group.pages.map((p) => <Tab key={p} id={p}>{SHORT[p] ?? p}</Tab>)}</TabList>
                </Tabs>
              </div>
            )}
            <Body page={page} />
          </div>
        </section>
      </div>
    </AppShellMock>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
