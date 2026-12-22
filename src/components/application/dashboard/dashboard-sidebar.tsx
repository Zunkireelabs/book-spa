"use client";

import { useTemplateCopy } from "@/components/foundations/template-copy/template-copy";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  RiCloseLine,
  RiSearchLine,
  RiSideBarFill,
} from "@remixicon/react";
import { Link } from "react-router-dom";
import { Button as AriaButton } from "react-aria-components";
import { Counter } from "@/components/base/badges/counter";
import { CloseButton } from "@/components/base/buttons/close-button";
import { Kbd } from "@/components/base/kbd/kbd";
import { Tooltip, TooltipTrigger } from "@/components/base/tooltip/tooltip";
import { cx } from "@/utils/cx";

/**
 * Figma sources:
 *   expanded  → Board UI → sidebars (node 5319:16265: Home tab open
 *               5319:15893, Chat tab open 5319:15987)
 *   collapsed → Board UI → Sidebar (node 3768:3382)
 *
 * Floating sidebar panel. Expanded: 260px wide, radius/3xl (24px), white 1px
 * border, "Background/Sidebar Elevation" shadow, bg background/secondary.
 * Everything sits 6px inside the panel's edge (the border and 5px of
 * padding): the tab row fills that width, and the profile row, Quick Search,
 * the rows and the bottom block are inset 6px more, which makes them 236px
 * wide. The tab row's 18px radius and those 6px make the panel's 24px, so it
 * caps the panel concentrically. Collapsed: 60px wide (36px icon items, 12px on each side); collapse
 * button sits centered above the workspace avatar, quick search becomes a
 * 36px neutral-200 square, nav items become icon-only squares, the team card
 * reduces to its avatar.
 *
 * The two states morph into each other: the panel width animates while
 * labels / badges / kbd collapse via max-width + opacity.
 *
 * Its rows sit behind three tabs at its top: Home (the dashboards and the
 * profile), Chat (the agent's actions over its threads) and Team, which lists
 * the six team settings pages. The team menu's People, Billing, Company
 * Details, Integrations, Notifications and Account Details rows link to the
 * same pages. A screen can bring its own `tabs`, or `items` for one flat list
 * without tabs.
 *
 * Each tab says what sits between the tab row and its rows (`header`). Home
 * keeps the user menu and Quick Search. Chat has neither: its rows start
 * right under the tab row, and the collapse control sits beside the first
 * one. Team shows the team's menu in the user menu's place, so the team card
 * at the bottom is left out there.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

/**
 * Collapsible text/badge slot: blurs + fades + shrinks away when the rail
 * closes, and blurs back in on expand. The icons/rows themselves stay pinned in
 * place — only these label/badge slots animate — so nothing jumps to center.
 */
function Collapsible({ collapsed, children, className }: { collapsed: boolean; children: ReactNode; className?: string }) {
  const localize = useTemplateCopy();
  return localize((
    <span
      className={cx(
        "flex min-w-0 items-center overflow-hidden transition-[max-width,opacity,filter] duration-300 ease-in-out",
        // Expanded, the cap is the row itself: a fixed cap (it was 160px)
        // clipped any label wider than it, "Components and Blocks" included.
        collapsed ? "max-w-0 opacity-0 blur-[3px]" : "max-w-full opacity-100 blur-0",
        className,
      )}
    >
      {children}
    </span>
  ));
}

function NavItem({
  icon: Icon,
  label,
  badge,
  isSelected = false,
  collapsed = false,
  href = "#",
  onClick,
}: {
  icon: IconComponent;
  label: string;
  badge?: ReactNode;
  isSelected?: boolean;
  collapsed?: boolean;
  href?: string;
  /** Action rows (e.g. Settings → modal) intercept the navigation. */
  onClick?: () => void;
}) {
  const localize = useTemplateCopy();
  // In-app paths go through the router (no page reload); anything else is a plain link.
  const Tag: any = !onClick && href.startsWith("/") ? Link : "a";
  return localize((
    <Tag
      {...(Tag === Link ? { to: href } : { href })}
      onClick={
        onClick
          ? (event: { preventDefault: () => void }) => {
              event.preventDefault();
              onClick();
            }
          : undefined
      }
      aria-current={isSelected ? "page" : undefined}
      aria-label={label}
      title={collapsed ? label : undefined}
      className={cx(
        "flex items-center justify-between overflow-hidden rounded-2lg p-2",
        "transition-[width,background-color] duration-300 ease-in-out",
        collapsed ? "w-9" : "w-full",
        isSelected
          ? "bg-linear-to-b from-accent-500 to-accent-600 shadow-nav-selected"
          : "hover:bg-background-secondary-hover",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon
          className={cx("size-5 shrink-0", isSelected ? "text-white" : "text-foreground-icon-secondary")}
          aria-hidden
        />
        <Collapsible collapsed={collapsed}>
          <span
            className={cx(
              "text-body-medium whitespace-nowrap",
              isSelected ? "text-white" : "text-text-secondary",
            )}
          >
            {label}
          </span>
        </Collapsible>
      </span>
      {badge && <Collapsible collapsed={collapsed}>{badge}</Collapsible>}
    </Tag>
  ));
}

/** A row nested under another: a label and an optional trailing note, no icon. */
export interface DashboardNavSubItem {
  key: string;
  label: string;
  href?: string;
  /** A short trailing note, a thread's age for one ("34m"). */
  badge?: string;
  /** Marks the open one, which carries the hover fill. The sidebar's `selected` marks one by key too. */
  current?: boolean;
}

/** A primary navigation row. Rows without an `href` are decoration only. */
export interface DashboardNavItem {
  key: string;
  label: string;
  icon: IconComponent;
  href?: string;
  badge?: string | number;
  /** Rows nested under this one. The row then opens and closes them instead of navigating. */
  children?: DashboardNavSubItem[];
  /** The icon while the nested rows show, an open folder for a folder. */
  openIcon?: IconComponent;
  /** Whether the nested rows show at first. */
  defaultOpen?: boolean;
}

/** A titled group of rows under a tab's own rows. */
export interface DashboardNavSection {
  key: string;
  title: string;
  items: DashboardNavItem[];
}

/** Kept as a name for callers that typed their `selected` prop; any key works. */
export type DashboardNavKey = string;

/**
 * A tab over the primary rows. With `tabs`, a row of them sits at the very top
 * of the sidebar: the open one shows its icon and label on a raised thumb, the
 * rest their icon, and the rows under Quick Search are the open tab's.
 */
export interface DashboardNavTab {
  key: string;
  label: string;
  icon: IconComponent;
  items: DashboardNavItem[];
  /** Runs when this tab is picked (a screen can also move to another page). */
  onOpen?: () => void;
  /** Titled groups under the rows, 24px apart. */
  sections?: DashboardNavSection[];
  /**
   * What sits between the tab row and this tab's rows. "user", the default:
   * the user menu and Quick Search. "team": the team's menu in the user
   * menu's place, over Quick Search; the team card at the bottom is left
   * out, since the team is already at the top. "none": nothing, the rows
   * start right under the tab row.
   */
  header?: "user" | "team" | "none";
  /**
   * The app's own panel in place of rows (the Assistant tab's chats). Quick
   * Search makes way for it; the collapsed rail shows the first tab without one.
   */
  content?: ReactNode;
  /** The open tab shows its icon alone (the Assistant tab in the approved mockup); the label stays its tooltip. */
  iconOnly?: boolean;
}

const NavPickContext = createContext<((key: string) => void) | undefined>(undefined);

/**
 * A row that holds nested rows (Figma node 5319:16207). Pressing it opens and
 * closes them, 2px under the row and 2px apart. The nested rows are 30px tall
 * and start where the row's label does, 36px in; the open one carries the
 * hover fill, and a trailing note sits in a 4px-radius chip.
 */
function NavFolder({
  item,
  selected,
  collapsed,
  forceOpen = false,
}: {
  item: DashboardNavItem;
  selected: string;
  collapsed: boolean;
  /** Shows the nested rows whatever the row's own state, for a search that matched one. */
  forceOpen?: boolean;
}) {
  const localize = useTemplateCopy();
  const pick = useContext(NavPickContext);
  const isCurrent = (child: DashboardNavSubItem) => child.current || child.key === selected;
  // Open at first when asked to be, or when it holds the current row.
  const [ownOpen, setOpen] = useState(item.defaultOpen ?? item.children?.some(isCurrent) ?? false);
  const open = forceOpen || ownOpen;
  const groupId = useId();
  const Icon = open ? (item.openIcon ?? item.icon) : item.icon;
  const shown = open && !collapsed;
  return localize((
    <div className="flex w-full flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={groupId}
        aria-label={item.label}
        title={collapsed ? item.label : undefined}
        onClick={() => setOpen(!ownOpen)}
        className={cx(
          "flex cursor-pointer items-center gap-2 overflow-hidden rounded-2lg p-2 text-start outline-none",
          "transition-[width,background-color] duration-300 ease-in-out hover:bg-background-secondary-hover",
          "focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset",
          collapsed ? "w-9" : "w-full",
        )}
      >
        <Icon className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden />
        <Collapsible collapsed={collapsed}>
          <span className="min-w-0 truncate text-body-medium text-text-secondary">{item.label}</span>
        </Collapsible>
      </button>
      <div
        id={groupId}
        inert={!shown || undefined}
        className={cx(
          "grid w-full transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
          shown ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex w-full flex-col gap-0.5 pt-0.5">
            {item.children?.map((child) => (
              <a
                key={child.key}
                href={child.href ?? "#"}
                aria-current={isCurrent(child) ? "page" : undefined}
                // A screen that switches threads in place takes the pick; a
                // row with nowhere to go stays put either way.
                onClick={
                  pick || !child.href
                    ? (event) => {
                        event.preventDefault();
                        pick?.(child.key);
                      }
                    : undefined
                }
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-2lg py-[5px] pe-2 ps-9 transition-colors duration-150",
                  isCurrent(child) ? "bg-background-secondary-hover" : "hover:bg-background-secondary-hover",
                )}
              >
                <span className="min-w-0 flex-1 truncate text-body-medium text-text-secondary">{child.label}</span>
                {child.badge !== undefined && (
                  <span className="shrink-0 rounded-sm bg-badge-neutral-background px-1 py-px text-caption-1-medium whitespace-nowrap text-text-secondary">
                    {child.badge}
                  </span>
                )}
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  ));
}

/**
 * The primary rows. A component of its own so the closures over `collapsed`
 * and the search query live here: built inline in the sidebar, the compiler
 * could not tell they leave `mobile` untouched and dropped the sidebar's
 * manual memoization.
 */
function NavRows({
  items,
  query,
  selected,
  collapsed,
  secondaryMatch,
}: {
  items: DashboardNavItem[];
  query: string;
  selected: string;
  collapsed: boolean;
  /** Whether Support or Settings matches, so "No results" only shows when nothing does. */
  secondaryMatch: boolean;
}) {
  const localize = useTemplateCopy();
  const has = (label: string) => label.toLocaleLowerCase().includes(query);
  // A row shows for its own label, or for its nested rows that match: then
  // only those, under their row.
  const shown = items.flatMap((item) => {
    if (has(item.label)) return [item];
    const children = item.children?.filter((child) => has(child.label));
    return children?.length ? [{ ...item, children }] : [];
  });
  if (shown.length === 0 && !secondaryMatch && !collapsed) {
    return localize(<p className="px-2 py-3 text-body-regular text-text-tertiary">No results</p>);
  }
  return shown.map((item) => {
      if (item.children) {
        return (
          <NavFolder key={item.key} item={item} selected={selected} collapsed={collapsed} forceOpen={query !== ""} />
        );
      }
      const isSelected = selected === item.key;
      return (
        <NavItem
          key={item.key}
          icon={item.icon}
          label={item.label}
          href={item.href}
          isSelected={isSelected}
          collapsed={collapsed}
          badge={
            item.badge !== undefined ? (
              <Counter color={isSelected ? "primary" : "neutral"}>{item.badge}</Counter>
            ) : undefined
          }
        />
      );
    });
}

/** Titled groups of rows (a small caps title each; a divider in the collapsed rail). */
// spaced: add the 16px between sections here (a parent that already gaps its children, like the tab panel, leaves it off).
function SectionList({ sections, selected, collapsed, spaced = false }: { sections: DashboardNavSection[]; selected: string; collapsed: boolean; spaced?: boolean }) {
  return sections.map((section, index) => (
    <div key={section.key} className={cx("flex w-full flex-col gap-1", spaced && index > 0 && "mt-4")}>
      {section.title && !collapsed && (
        <p className="px-2 pb-0.5 text-caption-2-medium uppercase tracking-wide whitespace-nowrap text-text-tertiary">{section.title}</p>
      )}
      {section.title && collapsed && index > 0 && <div className="mx-1 mb-1 h-px bg-border" />}
      <NavRows items={section.items} query="" selected={selected} collapsed={collapsed} secondaryMatch />
    </div>
  ));
}

/**
 * The tab row, Figma node 5319:15895: a 36px track holding a 32px thumb, 2px
 * inside it on every side and 2px from the tabs beside it.
 */
/** The open tab is 82px wide however short its label is. */
const TAB_OPEN_WIDTH = 82;
/** What a label too long for that keeps on each side: "Home", the widest one drawn, leaves 8px. */
const TAB_OPEN_INSET = 8;
const TAB_ICON = 20;
/** The track's padding, and the space between two tabs. */
const TAB_GAP = 2;
/**
 * The thumb's two effects. Raw Figma values, no token yet: a (0, 3) blur 4
 * drop shadow at 4% black over shadow/2xs, (0, 1) at 5% black.
 */
const TAB_THUMB_SHADOW = "shadow-[0_3px_4px_0_rgb(0_0_0/0.04),0_1px_0_0_rgb(0_0_0/0.05)]";
/** One curve and length for the thumb, the labels and the tabs they push along. */
const TAB_MORPH = "duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * The tabs, the open one and how to open another, shared by the tab row at
 * the very top and the rows under Quick Search. The profile row and the
 * search sit between the two, so they are tied by this context and by ids,
 * not by one wrapping element.
 */
const NavTabsContext = createContext<{
  tabs: DashboardNavTab[];
  active: DashboardNavTab;
  open: (key: string) => void;
  idFor: (part: "tab" | "panel", key: string) => string;
} | null>(null);

const rowOwns = (item: DashboardNavItem, key: string) =>
  item.key === key || (item.children ?? []).some((child) => child.key === key);

/** Whether `key` is the tab itself, one of its rows or a row nested under one. */
const tabOwns = (tab: DashboardNavTab, key: string) =>
  tab.key === key ||
  tab.items.some((item) => rowOwns(item, key)) ||
  (tab.sections ?? []).some((section) => section.items.some((item) => rowOwns(item, key)));

/**
 * Holds which tab is open. The tab holding the current page opens first;
 * picking another swaps the rows without leaving the page.
 */
function NavTabsRoot({ tabs, selected, children }: { tabs: DashboardNavTab[]; selected: string; children: ReactNode }) {
  const baseId = useId();
  const owner = tabs.find((tab) => tabOwns(tab, selected)) ?? tabs[0];
  // A pick holds for the page it was made on: a new page opens its own tab.
  const [pick, setPick] = useState<{ tab: string; selected: string } | null>(null);
  const picked = pick?.selected === selected ? tabs.find((tab) => tab.key === pick.tab) : undefined;
  const active = picked ?? owner;
  return (
    <NavTabsContext
      value={{
        tabs,
        active,
        open: (key) => { tabs.find((tab) => tab.key === key)?.onOpen?.(); setPick({ tab: key, selected }); },
        idFor: (part, key) => `${baseId}-${part}-${key}`,
      }}
    >
      {children}
    </NavTabsContext>
  );
}

/** The top of the sidebar: as it is without tabs, inside the tabs' state with them. */
function NavRoot({ tabs, selected, children }: { tabs?: DashboardNavTab[]; selected: string; children: ReactNode }) {
  if (!tabs || tabs.length === 0) return children;
  return (
    <NavTabsRoot tabs={tabs} selected={selected}>
      {children}
    </NavTabsRoot>
  );
}

/**
 * The tab row. The open tab takes a fixed width and the rest share what is
 * left, so the row always fills the sidebar.
 *
 * A switch is one movement: the thumb slides to the picked tab while that
 * tab's label opens and the old one's closes, and the tabs trade widths under
 * it. The thumb's place is worked out from the open tab's width, not read off
 * the moving tabs, so it travels straight to where it ends up.
 *
 * It is a tablist by hand: one tab in the focus order, the arrow keys, Home
 * and End move along it and open the tab they land on. React Aria's Tabs
 * would need to wrap the profile row and the search too, and it renders
 * everything inside it a second time, hidden, to collect its tabs.
 *
 * A tab that is not open shows only its icon, so pointing at it (or focusing
 * it) fills it a step darker than the track, darkens its icon and names it in
 * a tooltip. Figma draws neither state; the fill is the thumb's own pill, 32px
 * tall on a 16px radius.
 *
 * In the collapsed rail the row folds away and the open tab's icons stay.
 */
function NavTabList({ folded }: { folded: boolean }) {
  const localize = useTemplateCopy();
  const state = useContext(NavTabsContext);

  const labelNodes = useRef(new Map<string, HTMLSpanElement>());
  const labelObserver = useRef<ResizeObserver | null>(null);
  const [labelWidths, setLabelWidths] = useState<Record<string, number>>({});

  const measure = useCallback(() => {
    const next: Record<string, number> = {};
    labelNodes.current.forEach((node, key) => {
      // The used width, which a scaled preview leaves alone. A sidebar that is
      // not on screen (the closed drawer) has none yet and stays unmeasured.
      const width = parseFloat(getComputedStyle(node).width);
      // Rounded up to an even number: the icon and label are centred in the
      // thumb, and an odd slot would leave the icon on a half pixel.
      if (Number.isFinite(width)) next[key] = Math.ceil(width / 2) * 2;
    });
    setLabelWidths((previous) =>
      Object.keys(previous).length === Object.keys(next).length &&
      Object.keys(next).every((key) => previous[key] === next[key])
        ? previous
        : next,
    );
  }, []);

  // One observer for every label. A font arriving or a language change
  // resizes them, and a translated page hands over new tabs on every render,
  // so each label joins as it attaches and reports its first size from there.
  useIsomorphicLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    labelObserver.current = observer;
    labelNodes.current.forEach((node) => observer.observe(node));
    measure();
    return () => {
      observer.disconnect();
      labelObserver.current = null;
    };
  }, [measure]);

  if (!state) return null;
  const { tabs, active, open, idFor } = state;
  const activeIndex = tabs.indexOf(active);
  const others = tabs.length - 1;

  // Until the open tab's label is measured, the tab keeps its natural width
  // and carries the fill itself; the thumb takes over at the same size.
  const labelWidth = active.iconOnly ? 0 : labelWidths[active.key];
  const measured = labelWidth !== undefined;
  // The label's slot includes its 6px from the icon. An icon-only tab is its icon with 10px / 12px beside it.
  const openWidth = active.iconOnly ? TAB_ICON + 22 : Math.max(TAB_OPEN_WIDTH, TAB_OPEN_INSET * 2 + TAB_ICON + (labelWidth ?? 0));
  // The thumb starts past the track's padding and every tab before the open
  // one, each as wide as an equal share of the room the open tab leaves.
  const thumbStart =
    others > 0
      ? `calc(${TAB_GAP}px + ${activeIndex} * ((100% - ${TAB_GAP * 2}px - var(--tab-open) - ${others * TAB_GAP}px) / ${others} + ${TAB_GAP}px))`
      : `${TAB_GAP}px`;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const forward = getComputedStyle(event.currentTarget).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
    const back = forward === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
    const next =
      event.key === forward
        ? (activeIndex + 1) % tabs.length
        : event.key === back
          ? (activeIndex + others) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? others
              : -1;
    if (next < 0) return;
    event.preventDefault();
    open(tabs[next].key);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return localize((
    <div
      inert={folded || undefined}
      className={cx(
        "grid w-full transition-[grid-template-rows,opacity] duration-300 ease-in-out motion-reduce:transition-none",
        folded ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
      )}
    >
      {/* Clipped on the block axis only, for the fold: the thumb's shadow
          reaches a little past the track's sides. The 6px under the track is
          half of its 12px to the profile row and holds the shadow's fall. */}
      <div className="min-h-0 overflow-y-clip">
        <div className="pb-1.5">
          <div
            className="relative w-full rounded-[18px] bg-background-tertiary-default"
            style={{ "--tab-open": `${openWidth}px` } as CSSProperties}
          >
            {measured && (
              <span
                aria-hidden
                className={cx(
                  "pointer-events-none absolute top-0.5 h-8 rounded-2xl bg-foreground-full",
                  TAB_THUMB_SHADOW,
                  "transition-[inset-inline-start,width]",
                  TAB_MORPH,
                )}
                style={{
                  insetInlineStart: thumbStart,
                  width: others > 0 ? "var(--tab-open)" : `calc(100% - ${TAB_GAP * 2}px)`,
                }}
              />
            )}
            <div
              role="tablist"
              aria-label="Sections"
              aria-orientation="horizontal"
              onKeyDown={onKeyDown}
              className="relative flex w-full items-center gap-0.5 p-0.5"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = tab.key === active.key;
                return (
                  // Every tab keeps the same wrapper, open or not, so the
                  // button is never remounted mid-switch; the open tab's
                  // tooltip is only switched off. The button is React Aria's
                  // for the tooltip to hang on, drawn as a tab.
                  <TooltipTrigger key={tab.key} isDisabled={isActive && !tab.iconOnly}>
                  <AriaButton
                    id={idFor("tab", tab.key)}
                    aria-controls={idFor("panel", tab.key)}
                    excludeFromTabOrder={!isActive}
                    onPress={() => open(tab.key)}
                    render={(domProps) => <button {...domProps} role="tab" aria-selected={isActive} />}
                    className={cx(
                      "group flex cursor-pointer items-center justify-center outline-none",
                      "transition-[flex-grow,flex-basis,background-color]",
                      TAB_MORPH,
                      "focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset",
                      // Every tab is the thumb's size, 32px on a 16px radius,
                      // so the hover fill is the same pill as the open tab's.
                      "h-8 rounded-2xl",
                      !isActive && "hover:bg-background-tertiary-hover/55",
                      isActive && !measured && cx("min-w-[82px] bg-foreground-full px-2", TAB_THUMB_SHADOW),
                    )}
                    style={{
                      flex: isActive && others > 0 ? (measured ? "0 0 var(--tab-open)" : "0 0 auto") : "1 0 0px",
                    }}
                  >
                    {/* In the light theme every tab's icon is the same grey, the
                        open one's too: only the label is dark. In the dark
                        theme that grey sinks into the thumb, so the open
                        tab's icon has a token of its own: the same grey in
                        light, a brighter one in dark. */}
                    <Icon
                      className={cx(
                        "size-5 shrink-0 transition-colors duration-150 ease",
                        isActive
                          ? "text-foreground-icon-sidebar-tab"
                          : "text-foreground-icon-tertiary group-hover:text-foreground-icon-secondary",
                      )}
                      aria-hidden
                    />
                    <span
                      className={cx(
                        // A button centres its text; the label starts 6px after the icon.
                        "overflow-hidden text-start transition-[width,opacity]",
                        TAB_MORPH,
                        isActive && !tab.iconOnly ? "opacity-100" : "w-0 opacity-0",
                      )}
                      style={measured ? { width: isActive && !tab.iconOnly ? labelWidths[tab.key] : 0 } : undefined}
                    >
                      <span
                        ref={(node) => {
                          if (!node) return;
                          labelNodes.current.set(tab.key, node);
                          labelObserver.current?.observe(node);
                          return () => {
                            if (labelNodes.current.get(tab.key) === node) labelNodes.current.delete(tab.key);
                            labelObserver.current?.unobserve(node);
                          };
                        }}
                        className="inline-block ps-1.5 text-body-medium whitespace-nowrap text-text-primary"
                      >
                        {tab.label}
                      </span>
                    </span>
                  </AriaButton>
                  <Tooltip placement="bottom">{tab.label}</Tooltip>
                  </TooltipTrigger>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  ));
}

/**
 * The tabs in the collapsed rail (approved mockup 1C): stacked icons in the
 * same track, the open one on the raised thumb. A tab with its own panel has
 * no room in the rail, so picking it expands the sidebar first.
 */
function NavTabRail({ onExpand }: { onExpand: () => void }) {
  const state = useContext(NavTabsContext);
  if (!state) return null;
  const { tabs, active, open } = state;
  const shown = active.content ? (tabs.find((tab) => !tab.content) ?? active) : active;
  return (
    <div role="tablist" aria-label="Sections" aria-orientation="vertical" className="flex w-9 flex-col gap-0.5 rounded-[18px] bg-background-tertiary-default p-0.5">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const isActive = tab.key === shown.key;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-label={tab.label}
            title={tab.label}
            onClick={() => { if (tab.content) onExpand(); open(tab.key); }}
            className={cx(
              "flex size-8 cursor-pointer items-center justify-center rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset",
              isActive ? cx("bg-foreground-full", TAB_THUMB_SHADOW) : "hover:bg-background-tertiary-hover/55",
            )}
          >
            <Icon className={cx("size-5", isActive ? "text-foreground-icon-sidebar-tab" : "text-foreground-icon-tertiary")} aria-hidden />
          </button>
        );
      })}
    </div>
  );
}

/**
 * The open tab's rows. Every tab's rows stay mounted in one grid cell, so the
 * list keeps the height of its longest tab and nothing below it jumps; on a
 * switch they cross-fade in place. A search looks
 * through every tab's rows at once, nested ones included, in one flat list.
 */
function NavTabPanels({
  query,
  selected,
  collapsed,
  secondaryMatch,
  besideControl,
  bareLift,
}: {
  query: string;
  selected: string;
  collapsed: boolean;
  secondaryMatch: boolean;
  /**
   * Whether the sidebar's collapse (or close) control sits on the first row's
   * line when a tab has no header. That row then stops 8px short of the 20px
   * control.
   */
  besideControl: boolean;
  /**
   * How far a tab with no header sits above the others, in px: up over the
   * top rows it has none of, so its first row is centred on the top row's line.
   */
  bareLift: number;
}) {
  const state = useContext(NavTabsContext);
  if (!state) return null;
  const { tabs, idFor } = state;
  // The rail has no room for a tab's own panel: it shows the first tab of rows.
  const active = collapsed && state.active.content ? (tabs.find((tab) => !tab.content) ?? state.active) : state.active;
  const activeIndex = tabs.indexOf(active);
  const searching = query !== "";

  return (
    <>
      <div className={cx("grid w-full", searching && "hidden")}>
        {tabs.map((tab, index) => {
          const offset = index - activeIndex;
          return (
            <div
              key={tab.key}
              role="tabpanel"
              id={idFor("panel", tab.key)}
              aria-labelledby={idFor("tab", tab.key)}
              inert={offset !== 0 || undefined}
              // Each tab's rows stay where they belong whichever tab is
              // open, a tab with no header that much higher, so a switch
              // moves nothing: the rows only cross-fade.
              style={tab.header === "none" && bareLift > 0 ? { marginTop: -bareLift } : undefined}
              className={cx(
                "col-start-1 row-start-1 flex w-full min-w-0 flex-col gap-4", // one 16px gap between groups (the sections are direct children)
                // A cross-fade in place with no travel, sideways or up: both
                // read as a jump. The leaving rows go quickly; the arriving
                // ones follow them in.
                "transition-opacity ease-out motion-reduce:transition-none",
                offset === 0 ? "opacity-100 delay-100 duration-300" : "pointer-events-none opacity-0 duration-150",
              )}
            >
              {tab.content ? (offset === 0 && tab.content) : (
                <>
                  {tab.items.length > 0 && <div
                    className={cx(
                      "flex w-full flex-col gap-1",
                      tab.header === "none" && besideControl && !collapsed && "[&>:first-child]:w-[calc(100%-28px)]",
                    )}
                  >
                    <NavRows items={tab.items} query="" selected={selected} collapsed={collapsed} secondaryMatch />
                  </div>}
                  {tab.sections && <SectionList sections={tab.sections} selected={selected} collapsed={collapsed} />}
                </>
              )}
            </div>
          );
        })}
      </div>

      {searching && (
        <div className="flex w-full flex-col gap-1">
          <NavRows
            items={tabs.flatMap((tab) => [
              ...tab.items,
              ...(tab.sections ?? []).flatMap((section) => section.items),
            ])}
            query={query}
            selected={selected}
            collapsed={collapsed}
            secondaryMatch={secondaryMatch}
          />
        </div>
      )}
    </>
  );
}

/**
 * The collapse control's glyph (Figma node 5319:16187): Remix side-bar-fill in
 * the tertiary icon grey, pressed into the panel by a 1px highlight under it
 * and a 1px shade inside its top edge. CSS has no inner shadow for a glyph, so
 * both come from one SVG filter. The shade is a raw Figma value, 8% black, no
 * token yet; the highlight is the panel's own white edge, which turns with the
 * theme.
 */
function CollapseGlyph({ className }: { className?: string }) {
  // useId's punctuation is not safe inside url(#…).
  const filterId = `sidebar-emboss-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <>
      <svg aria-hidden width="0" height="0" className="absolute">
        <filter id={filterId} colorInterpolationFilters="sRGB">
          <feOffset in="SourceAlpha" dy="1" result="lowered" />
          <feFlood style={{ floodColor: "var(--color-border-button-white)" }} result="light" />
          <feComposite in="light" in2="lowered" operator="in" result="highlight" />
          <feComposite in="SourceAlpha" in2="lowered" operator="out" result="rim" />
          <feFlood floodColor="#000" floodOpacity="0.08" result="dark" />
          <feComposite in="dark" in2="rim" operator="in" result="shade" />
          <feMerge>
            <feMergeNode in="highlight" />
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="shade" />
          </feMerge>
        </filter>
      </svg>
      <RiSideBarFill className={className} style={{ filter: `url(#${filterId})` }} aria-hidden />
    </>
  );
}

export interface DashboardSidebarProps {
  /** Rendered inside the mobile drawer: always expanded, close button instead of collapse. */
  mobile?: boolean;
  onClose?: () => void;
  /** Expanded width fills its container below `lg` instead of the fixed
   *  260px (e.g. the landing page, where the sidebar isn't in a drawer).
   *  Collapsed width stays the fixed 60px rail at every breakpoint — the
   *  whole point of collapsing is to shrink, so it must never get
   *  overridden back to full width. */
  fluid?: boolean;
  /** Hide the theme control (the team menu's Appearance row) when the sidebar is used as marketing artwork. */
  showThemeToggle?: boolean;
  /**
   * The current row's key: a primary row shows the selected (filled blue)
   * state, a nested one its fill. The tab holding it opens; a tab's own key
   * opens that tab with no row marked.
   */
  selected?: DashboardNavKey;
  /** One flat list of primary rows in place of the tabs, for a screen with a short navigation of its own. */
  items?: DashboardNavItem[];
  /** Removes the floating panel treatment for a sidebar revealed beneath mobile content. */
  flat?: boolean;
  className?: string;
  /** The tabs over the primary rows. Home, Chat and Team (`DASHBOARD_NAV_TABS`) unless a screen brings its own. */
  tabs?: DashboardNavTab[];
  /** Routes for team menu rows, keyed by row label ("People", "Billing", ...). The team settings routes by default. */
  teamMenuLinks?: Partial<Record<string, string>>;
  /** Label of the team menu row for the current route. On a settings page its row in the Team tab is selected too. */
  teamMenuSelected?: string;
  /** Route of the Support row, the settings routes' Support page by default; `selected="support"` marks it. */
  supportHref?: string;
  /**
   * Called with a nested row's key when it is picked, in place of following
   * its link: for a screen that switches threads without leaving the page.
   */
  onSubItemSelect?: (key: string) => void;
  /** Controlled collapse (the app keeps it across pages); the sidebar keeps its own state without these. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Titled groups of rows in place of `items` (a heading each; a divider in the collapsed rail). */
  sections?: DashboardNavSection[];
  /** The top-left slot (the user menu in the template). */
  brand?: ReactNode | ((state: { collapsed: boolean }) => ReactNode);
  /** The bottom slot under the footer rows (the team card in the template). */
  footer?: ReactNode | ((state: { collapsed: boolean }) => ReactNode);
  /** Rows pinned above the footer (Settings). */
  footerItems?: DashboardNavItem[];
  /** Quick Search opens this (the app's command palette) instead of filtering the rows. */
  onQuickSearch?: () => void;
  quickSearchHint?: string;
}

/** The sidebar, fed by the app: its own rows (`items` or `sections`), brand, footer and search. */
export function AppSidebar(props: DashboardSidebarProps) {
  return <SidebarPanel {...props} />;
}

/** The panel inside its tabs' state, so the panel itself can read the open tab. */
function SidebarPanel(props: DashboardSidebarProps) {
  return (
    <NavRoot tabs={props.tabs} selected={props.selected ?? ""}>
      <SidebarBody {...props} />
    </NavRoot>
  );
}

function SidebarBody({
  mobile = false,
  onClose,
  fluid = false,
  showThemeToggle = true,
  selected = "home",
  items = [],
  flat = false,
  className,
  tabs,
  teamMenuLinks,
  teamMenuSelected,
  supportHref,
  onSubItemSelect,
  collapsed: collapsedProp,
  onCollapsedChange,
  sections,
  brand,
  footer,
  footerItems,
  onQuickSearch,
  quickSearchHint,
}: DashboardSidebarProps) {
  const localize = useTemplateCopy();
  const nav = useContext(NavTabsContext);
  // What the open tab puts over its rows; without tabs, the user menu and search.
  const header = nav?.active.header ?? "user";
  const bare = header === "none";
  const showsUser = !nav || nav.tabs.some((tab) => (tab.header ?? "user") === "user");
  const showsTeam = nav?.tabs.some((tab) => tab.header === "team") ?? false;
  const [collapsedInternal, setCollapsedInternal] = useState(false);
  const collapsedState = collapsedProp ?? collapsedInternal;
  const setCollapsed = (next: boolean) => { setCollapsedInternal(next); onCollapsedChange?.(next); };
  const [suppressUserHover, setSuppressUserHover] = useState(false);
  const [searchActive, setSearchActive] = useState(false);
  const [query, setQuery] = useState("");
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchFieldRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const collapsed = mobile ? false : collapsedState;
  // The open tab brings its own panel (and the rail, which cannot show one, keeps its search).
  const contentTab = Boolean(nav?.active.content) && !collapsed;
  const hasSearch = !bare; // shown on every tab, the Assistant's too, so the tab row under it never moves
  const slot = (node: ReactNode | ((state: { collapsed: boolean }) => ReactNode)) => (typeof node === "function" ? node({ collapsed }) : node);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(normalizedQuery);
  const secondaryLabels = ["Support", "Settings"];
  const secondaryMatch = secondaryLabels.some(matches);

  const activateSearch = useCallback(() => {
    if (!mobile) setCollapsed(false);
    setSearchActive(true);
  }, [mobile]);

  const deactivateSearch = useCallback((restoreFocus: boolean) => {
    setQuery("");
    setSearchActive(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => searchTriggerRef.current?.focus());
    }
  }, []);

  useEffect(() => {
    if (!searchActive) return;
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [searchActive]);

  useEffect(() => {
    if (!searchActive) return;

    const onOutsideClick = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && searchFieldRef.current?.contains(target)) return;
      deactivateSearch(false);
    };

    document.addEventListener("click", onOutsideClick);
    return () => document.removeEventListener("click", onOutsideClick);
  }, [deactivateSearch, searchActive]);

  useEffect(() => {
    // A tab without the search leaves the shortcut to the browser.
    if (!hasSearch || onQuickSearch) return;
    const onShortcut = (event: KeyboardEvent) => {
      if (event.key.toLocaleLowerCase() === "l" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        activateSearch();
      }
    };

    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [activateSearch, hasSearch, onQuickSearch]);

  const teamOnTop = header === "team";
  // A list longer than the panel scrolls: a fade at the bottom says more rows are below (a hidden menu item with no hint fails QS 11).
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return undefined;
    const update = () => setMoreBelow(el.scrollHeight - el.clientHeight - el.scrollTop > 4);
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, [selected, collapsed]);
  return localize((
    <aside
      className={cx(
        "flex h-full shrink-0 flex-col justify-between overflow-hidden",
        // 6px from the panel's outer edge to the tab row: the 1px border and
        // 5px of padding, or 6px of padding where there is no border.
        flat
          ? "bg-background-full p-1.5"
          : "rounded-3xl border border-border-button-white bg-background-secondary-default p-[5px] shadow-sidebar",
        "transition-[width] duration-300 ease-in-out",
        // Collapsed rail keeps the 60px spec: those 6px and the content's own
        // 6px on each side leave an exactly 36px column, so the w-9 (36px)
        // icon items center.
        collapsed ? "w-[60px]" : fluid ? "w-full lg:w-[260px]" : "w-[260px]",
        className,
      )}
    >
      {/* `overflow-y: auto` forces the x axis to clip too, and this box hugs
          its contents on every side — so the tab thumb's shadow, the selected
          item's 1px ring, the profile's hover pill (which outsets 6px) and
          focus rings all landed outside it. Padding moves the clip edge out to
          the panel's border; the matching negative margin borrows that space
          back from the rail's own padding, leaving every child exactly where
          it was. */}
      <NavPickContext value={onSubItemSelect}>
      <div className="relative flex min-h-0 flex-col">
      <div ref={scrollerRef} className="-m-[5px] flex min-h-0 w-[calc(100%+10px)] flex-col overflow-y-auto p-[5px] sidebar-scroll">
        {/* Everything else sits 6px further in. The 6px on top and the 6px
            under the tab row make its 12px to the profile row; with no tab
            row (or the rail's folded one) the same 6px puts the profile row
            12px from the panel's edge. */}
        <div className="flex w-full flex-col px-1.5 pt-1.5">
          {/* The rail's tabs sit at its very top (mockup 1C), over the expand control. */}
          {tabs && collapsed && <div className="pb-2.5"><NavTabRail onExpand={() => setCollapsed(false)} /></div>}

          {/* The open tab's menu (the user's, the team's or none) and the
              collapse control. Nothing here changes size with the tab: on a
              switch the menus and the search only fade, and a tab with no
              header shows its rows over this space (`bareLift`). */}
          <div
            className={cx(
              "flex w-full transition-[gap] duration-300 ease-in-out",
              collapsed
                ? "flex-col-reverse items-start justify-center gap-2.5"
                : cx("flex-row items-center justify-between", mobile && flat ? "h-9" : "h-8"),
            )}
          >
            {/* The clip is here to hide the label as `max-width` animates shut,
                but it also cropped the trigger's hover pill down to four corner
                arcs. Same trick as the scroller: pad the clip box out by the
                pill's 8px reach and pull it back with a negative margin, so the
                widths below are 16px larger than the footprint they produce. */}
            <div
              className={cx(
                "-m-2 min-w-0 overflow-hidden p-2 transition-[max-width,opacity,transform] duration-300 ease-in-out",
                mobile && flat && searchActive
                  ? "max-w-0 scale-95 opacity-0"
                  : "max-w-[206px] scale-100 opacity-100",
                // With no menu to show, the rail has no room to hold the empty
                // slot open. Expanded it keeps its place, but lets the pointer
                // through to the first row, which shares this line: the scale
                // above makes this box paint over the rows.
                bare && (collapsed ? "hidden" : "pointer-events-none"),
              )}
            >
              {slot(brand)}
            </div>
            {mobile && flat ? (
              <div
                ref={searchFieldRef}
                inert={!hasSearch || undefined}
                className={cx(
                  "flex h-9 items-center overflow-hidden rounded-full bg-background-tertiary-default transition-[width,box-shadow,opacity] duration-300 ease-in-out",
                  searchActive
                    ? "w-full gap-2 pe-2.5 ps-2 ring-2 ring-inset ring-border-button-active"
                    : "w-9 gap-0 px-2",
                  !hasSearch && "pointer-events-none opacity-0",
                )}
              >
                <button
                  ref={searchTriggerRef}
                  type="button"
                  aria-label="Search"
                  onClick={activateSearch}
                  className="flex size-5 shrink-0 cursor-pointer items-center justify-center text-foreground-icon-secondary"
                >
                  <RiSearchLine className="size-5" aria-hidden />
                </button>
                <input
                  ref={searchInputRef}
                  type="search"
                  aria-label="Filter template navigation"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      deactivateSearch(true);
                    }
                  }}
                  placeholder="Search..."
                  tabIndex={searchActive ? 0 : -1}
                  className={cx(
                    "min-w-0 bg-transparent text-body-medium tracking-[-0.015em] text-text-primary outline-none placeholder:text-text-tertiary",
                    "transition-[width,opacity] duration-200 ease-in-out",
                    searchActive
                      ? "w-full flex-1 opacity-100 delay-100"
                      : "pointer-events-none w-0 flex-none opacity-0 delay-0",
                  )}
                />
                <CloseButton
                  size="2xs"
                  aria-label="Clear navigation search"
                  onClick={() => deactivateSearch(true)}
                  className={cx(
                    "shrink-0 bg-background-tertiary-hover transition-opacity duration-150",
                    searchActive ? "opacity-100 delay-150" : "pointer-events-none opacity-0 delay-0",
                  )}
                />
              </div>
            ) : mobile ? (
              <button
                type="button"
                aria-label="Close sidebar"
                onClick={onClose}
                className="relative z-10 cursor-pointer text-foreground-icon-secondary"
              >
                <RiCloseLine className="size-5" aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!collapsed}
                onClick={() => {
                  const isExpanding = collapsedState;
                  if (!isExpanding) deactivateSearch(false);
                  setCollapsed(!collapsedState);
                  setSuppressUserHover(isExpanding);
                }}
                className={cx(
                  // Above the nav, whose first row shares this line when the tab has no menu.
                  "relative z-10 cursor-pointer text-foreground-icon-tertiary transition-transform duration-300 ease-in-out",
                  collapsed && "flex w-9 items-center justify-center",
                )}
              >
                <CollapseGlyph
                  className={cx("size-5 transition-transform duration-300 ease-in-out", collapsed ? "rtl:-scale-x-100" : "-scale-x-100 rtl:scale-x-100")}
                />
              </button>
            )}
          </div>


          <div className="flex w-full flex-col">
            {/* Quick search, 12px under the top row. On a tab that has no
                search it fades and keeps its place, under that tab's rows;
                the rail, which cannot switch tabs, drops it. */}
            {!flat && (
            <div
              inert={!hasSearch || undefined}
              className={cx(
                "pt-3 transition-opacity duration-200 ease-out motion-reduce:transition-none",
                !hasSearch && (collapsed || contentTab ? "hidden" : "pointer-events-none opacity-0"),
              )}
            >
            {searchActive && !collapsed ? (
              <div
                ref={searchFieldRef}
                className="flex w-full items-center gap-2 rounded-full bg-background-tertiary-default py-2 pe-2.5 ps-2 ring-2 ring-inset ring-border-button-active transition-[background-color,box-shadow] duration-[var(--input-transition-ms)] ease"
              >
                <RiSearchLine className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden />
                <input
                  ref={searchInputRef}
                  type="search"
                  aria-label="Filter template navigation"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      deactivateSearch(true);
                    }
                  }}
                  placeholder="Search navigation…"
                  className="min-w-0 flex-1 bg-transparent text-body-medium text-text-primary outline-none placeholder:text-text-tertiary"
                />
                <CloseButton
                  size="2xs"
                  aria-label="Clear navigation search"
                  onClick={() => deactivateSearch(true)}
                  className="bg-background-tertiary-hover"
                />
              </div>
            ) : (
              <button
                ref={searchTriggerRef}
                type="button"
                aria-label="Quick Search"
                title={collapsed ? "Quick Search" : undefined}
                onClick={onQuickSearch ?? activateSearch}
                className={cx(
                  "flex cursor-pointer items-center gap-2 p-2 hover:bg-background-tertiary-hover/55",
                  "transition-[width,border-radius,background-color] duration-300 ease-in-out",
                  collapsed
                    ? "w-9 rounded-full bg-background-tertiary-default"
                    : "w-full rounded-full bg-background-tertiary-default",
                )}
              >
                <span className={cx("flex min-w-0 items-center gap-2", !collapsed && "flex-1")}>
                  <RiSearchLine className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden />
                  <Collapsible collapsed={collapsed}>
                    <span className="text-body-medium whitespace-nowrap text-text-secondary">
                      Quick Search
                    </span>
                  </Collapsible>
                </span>
                <Collapsible collapsed={collapsed}>
                  <Kbd>{quickSearchHint ?? "⌘L"}</Kbd>
                </Collapsible>
              </button>
            )}
            </div>
            )}

            {/* The tab row under Quick Search (user 2026-12-08), 12px from it. */}
            {tabs && <div className="pt-3"><NavTabList folded={collapsed} /></div>}

            {/* Primary nav: rows as wide as the content, 236px in the panel,
                12px under what is over them. */}
            <nav className={cx("mt-3 flex w-full flex-col", !tabs && "gap-1")}>
              {tabs ? (
                <NavTabPanels
                  query={normalizedQuery}
                  selected={selected}
                  collapsed={collapsed}
                  secondaryMatch={secondaryMatch}
                  besideControl={!(mobile && flat)}
                  // Up past the search and its 12px (where there is one) and
                  // the 12px over it, onto the top row's line, centred on it:
                  // the collapse control stays exactly where every tab has
                  // it, so a 36px row on the 32px line starts 2px above it.
                  // The rail drops those rows for such a tab instead.
                  bareLift={collapsed ? 0 : ((mobile && flat ? 36 : 32) + 36) / 2 + 12 + (flat ? 0 : 48)}
                />
              ) : sections ? (
                <SectionList sections={sections} selected={selected} collapsed={collapsed} spaced />
              ) : (
                <NavRows
                  items={items}
                  query={normalizedQuery}
                  selected={selected}
                  collapsed={collapsed}
                  secondaryMatch={secondaryMatch}
                />
              )}
            </nav>
          </div>
        </div>
      </div>
      {moreBelow && <span aria-hidden className={cx("pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t to-transparent", flat ? "from-background-full" : "from-background-secondary-default")} />}
      </div>
      </NavPickContext>

      {/* Inset 6px like the content above it: pinned rows (Settings), then the app's footer. */}
      <div className="flex w-full shrink-0 flex-col gap-1 p-1.5">
        {footerItems && footerItems.length > 0 && (
          <nav className="flex w-full flex-col gap-1">
            {footerItems.map((item) => (
              <NavItem key={item.key} icon={item.icon} label={item.label} href={item.href} isSelected={selected === item.key} collapsed={collapsed} />
            ))}
          </nav>
        )}
        {slot(footer)}
      </div>
    </aside>
  ));
}
