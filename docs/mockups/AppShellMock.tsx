// PREVIEW ONLY: a stand-in for the app's left menu and content card, so a mockup is judged at the width it really gets. Not imported by the app.
import { RiCalendarLine, RiDashboardLine, RiGroupLine, RiBarChartLine, RiSettings3Line, RiUserStarLine, RiScissors2Line, RiWalletLine } from "@remixicon/react";
import { cx } from "@/utils/cx";

const NAV = [[RiDashboardLine, "Dashboard"], [RiCalendarLine, "Calendar"], [RiScissors2Line, "Bookings"], [RiGroupLine, "Customers"], [RiUserStarLine, "Staff"], [RiWalletLine, "Payments"], [RiBarChartLine, "Reports"], [RiSettings3Line, "Settings"]] as const;

export function AppShellMock({ active, children }: { active: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen bg-[#EBEBEB]">
      <aside className="hidden w-60 shrink-0 flex-col lg:flex">
        <div className="flex h-[52px] items-center px-5 text-title-2-medium text-text-primary">Zenly</div>
        <nav className="flex flex-col gap-0.5 px-3">
          {NAV.map(([I, l]) => (
            <span key={l} className={cx("flex items-center gap-2.5 rounded-lg px-3 py-2 text-body-medium", l === active ? "bg-white text-text-primary shadow-xs" : "text-text-secondary")}><I className="size-[18px]" aria-hidden />{l}</span>
          ))}
        </nav>
      </aside>
      <main className="m-0 min-w-0 flex-1 bg-white lg:m-2 lg:ml-0 lg:rounded-2xl">{children}</main>
    </div>
  );
}
