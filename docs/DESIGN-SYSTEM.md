# Zennly design system: one look everywhere

**Status:** v2, 2026-12-10, ZNLY-566 (BoardUI port). Owner decision: **the brand colour is `#309d4b`**, and every
component (button, input, dropdown, sidebar, menu, icon) is **BoardUI's, at BoardUI's sizes and fonts.** No local variants.
Values below are read from the code (`src/styles/theme.css`, `typography.css`, `src/components/base/*`,
`dashboard-sidebar.tsx`) and BoardUI's own source. If a number here and the code disagree, the code is right: fix this file.
Read with `docs/DESIGN-DIRECTION.md` and CLAUDE.md quality standards 8, 9, 12, 13.

## 1. Rules that never bend

1. **Semantic tokens only.** No hex, no `bg-gray-*` / `text-green-*`, no `dark:` colours, no arbitrary `rounded-[7px]`.
2. **Type is a composite utility** (`text-body-medium`), never `text-sm font-medium` rebuilt by hand.
3. **BoardUI component first.** Button, Input, Select, Dropdown, Tooltip, Counter, Kbd, DatePicker come from
   `components/base/*`. The app's `components/ui/*` wrappers (`Button`, `CustomSelect`) keep their old props but
   must draw with the BoardUI component. A new look-alike is not allowed (ask the lead).
4. **Fix the token, not the screen.** A colour or size looks wrong everywhere → change the token or the one component.
5. **Font: Inter** for every family (`--font-sans`). Numbers/code only: JetBrains Mono (`font-mono`).

## 2. Colour

Brand = accent ramp in `tailwind.css`, **500 = `#309d4b`**:

| 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
|---|---|---|---|---|---|---|---|---|---|---|
| `#eef7f1` | `#deefe2` | `#bde0c5` | `#93cca1` | `#62b576` | **`#309d4b`** | `#298740` | `#226e34` | `#1a5629` | `#144220` | `#0c2914` |

Accent drives: primary button (gradient 500→600), ghost button and link text, checkbox / radio / switch / slider,
tabs, the selected sidebar row, and the focus ring. Re-tint the product by editing this ramp only.

| Job | Token / class |
|---|---|
| Text | `text-text-primary` · `-secondary` · `-tertiary` · `text-text-disabled` · `text-text-error-primary` |
| Surface | `bg-background-primary-default` (+ `-hover`, `-active`, `-disabled`) · `bg-background-secondary-default` · `bg-background-tertiary-default` (segmented tracks, chips) |
| Border | `border-border-button-default` (+ `-hover`, `-active`) · `border-separator-border` · `border-border` |
| Icon | `text-foreground-icon-secondary` (default) · `-tertiary` · `-quaternary` (hint icons) |
| Focus | `ring-2 ring-offset-2 ring-border-focus-ring` (built into every BoardUI control) |
| Status | success / warning / error tokens, shown with a `StatusPill` + label, never by colour alone |

Blue is for content (info notices, charts), never for actions. **`--color-primary` now equals accent-500 (`#309d4b`)** (2026-12-10), so the old `bg-primary` / `text-primary` classes render the same green as BoardUI; new code still prefers `accent-*` / button tokens.

## 3. Typography (Inter)

Size / line-height / weight, set together by the utility:

| Utility | Size / line | Weight | Use |
|---|---|---|---|
| `text-title-2-medium` | 20 / 26 | 500 | Page title |
| `text-headline-medium` | 16 / 22 | 500 | Card, panel, dialog heading |
| `text-body-medium` | 14 / 20 | 500 | **Buttons, nav rows, field labels, select trigger and rows, table headings** |
| `text-body-regular` | 14 / 20 | 400 | Paragraphs, input value, table cells |
| `text-body-2-medium` | smaller body | 500 | Small (`sm`) select, dense tables |
| `text-caption-1-regular` / `-medium` / `-semibold` | 12 / 16, +0.15px | 400 / 500 / 600 | Hints, error text, counters, `xs` buttons (semibold) |

Sidebar section labels are the one exception: 11px, medium, uppercase, `tracking-wide`, `text-text-tertiary`.
Inputs on phone stay 16px (iOS zoom rule in `tailwind.css`); do not override it.

## 4. Buttons (BoardUI Button, via `components/ui/Button`)

| Variant | Look | Use | Per view |
|---|---|---|---|
| `primary` | accent gradient, white text, `shadow-xs` | The one main action: Save, Book, Collect payment | **One** |
| `secondary` | white fill, 1px `border-button-default`, dark text; hover darkens border | Cancel, Export, Add filter, everything else that acts | Many |
| `ghost` | no fill, accent text, tint on hover | Row / toolbar / "View all" actions | Many |
| `danger` | red gradient, white text | Irreversible: Delete, Void, Cancel booking. Only the final confirm in a `ConfirmDialog` | Confirm step only |

| Size | Height | Radius | Padding | Text | Icon | Icon-only |
|---|---|---|---|---|---|---|
| `medium` (default) | 36 px | `rounded-2lg` (10px) | 8 | `text-body-medium` | 20 px | 36×36 |
| `small` | 32 px | `rounded-lg` | 8 / 6 | `text-body-medium` | 18 px | 32×32 |
| `xs` | 24 px | `rounded-sm` | 8 | `text-caption-1-semibold` | 14 px | 24×24 |

- Icon-to-label gap 2px, label has 4px side padding (2px on `small`/`xs`). Buttons hug their label; `fullWidth` only in bottom sheets / phone dialogs.
- Forms, dialogs, toolbars: `medium`. Dense table rows and card headers: `small`. `xs` only inside rows/chips. Never mix sizes in one row. Phone: `medium` (touch).
- Icon-only: `iconOnly` + `aria-label`, any variant (usually `ghost`).
- `loading` shows the spinner and disables; `disabled` is the token state, never an opacity class.
- No `success` / `warning` / `info` buttons. Do not pass `bg-*` / `text-*` classes to a Button.
- Link-style inline text action: BoardUI `LinkButton`, not a styled `<a>`.

## 5. Form fields

**Input** (`CONTROL` in `components/ui/control.js`, re-exported by `PanelFormKit`; every bare text input and textarea gets the same look from a global rule in `tailwind.css`): **the BoardUI Input (`components/base/input`) in white** (developer's call 2026-12-11: BoardUI's design, white fill instead of its grey). `bg-background-primary-default`, no border, `rounded-2lg`, `shadow-xs`, a 1px inset outline `border-button-default` at rest; hover: the outline goes `border-button-hover`; focus: a 2px inset ring `border-button-active`. 36px (44 on phone). Value `text-body-regular` `text-text-primary`, placeholder `text-text-tertiary`. Search boxes are the BoardUI `SearchField`. Phone number stays 16px on phone (iOS zoom). Invalid: `CONTROL_ERROR` (red ring) + `text-text-error-primary` message. Disabled: `input-disabled-*` tokens. Never hand-write an input's classes: use `CONTROL`.

**Label** above the field: `text-body-medium text-text-primary`, 4px gap to the field, red `*` when required.
**Hint / error** below: `text-caption-1-medium`, `text-text-secondary` (error: `text-text-error-primary`).

**Dropdown / select** (BoardUI `Select`, replaces `CustomSelect` internals; same rule as CLAUDE.md standard 8, no native `<select>`):
- Trigger: white fill, 1px `border-button-default`, `shadow-xs`, `rounded-2lg`, `px-2.5 py-2` (36px), `text-body-medium`,
  16px chevron in `text-text-secondary` that rotates 180° open. `sm` size: `px-[7px] py-1`, `text-body-2-medium`, 14px chevron.
  Hover: `background-primary-hover` + `border-button-hover`. Focus: the accent ring.
- Menu (compact, default): `rounded-[14px]`, 1px border, `shadow-dropdown`, 4px padding, **as wide as the trigger**; rows
  `px-2 py-1.5`, `rounded-2lg`, 4px apart, `text-body-medium text-text-primary`; hover/selected `bg-dropdown-item-hover-background`.
  Shows ~6½ rows (232px), then scrolls under a soft top fade; opens centred on the selected row.
- `comfortable` (266px wide, 8px padding) only for rich rows (avatar + text). Opens with 150ms fade/scale; z above modals (`z-110`).
- **Option icons:** a choice with a natural glyph shows it, 18 px, before the label, in the trigger and in the row. Gender: `Mars` (Male) / `Venus` (Female), as a `Segmented` (2 choices) or a `CustomSelect` option `icon`. Same icon in every screen that asks gender.
- **Action menus** (profile, "more", row actions): BoardUI `Dropdown`, same surface and rows, with icons.

**Step bar (wizards):** three equal segments (`h-1`, accent when reached, `background-tertiary` otherwise), each with its name under it in `text-caption-1-medium` (current: primary text, done: accent + check, next: tertiary). No `1/3` counter.

**Pick rows (customer / service / staff pickers):** 10 px-radius rows with a 40 px `rounded-2lg` icon tile (accent gradient + white icon for a primary choice such as New customer, neutral tile for Walk-in `Footprints`, accent-50 initial for an existing person), hover `dropdown-item-hover-background`, picked row accent-50 + check. Search field = the filled Input look.

**Multi-step panels (New booking: Who → What → Review):** one footer, same on every step: `secondary` Back (Cancel on step 1) on the left of `primary` Next / Create booking, both `medium`, from `components/ui/Button`. The reason a step cannot continue sits to the left of the buttons in `text-caption-1-medium`. The Create button uses `loading`, not a hand-made spinner.

## 6. Icons

- Library: **Remix Icons** (`@remixicon/react`) for BoardUI parts; the app's `components/AppIcon` (Lucide names) in
  existing screens until ported. Never mix two libraries inside one control.
- **Sizes:** 20 px nav rows, sidebar tabs, input adornments, `medium` buttons · 18 px `small` buttons · 16 px chevrons,
  label info icon · 14 px `xs` buttons, small chevron. Nothing else (no 22, 24 px in controls).
- Colour: `text-foreground-icon-secondary` default, `-tertiary` quiet, white on a selected accent row. Decorative icons
  `aria-hidden`; icon-only buttons need `aria-label`.

## 7. Sidebar and navigation

- Width **260 px** (collapsed **60 px**), floating card `rounded-3xl`, 1px `border-button-white`, `shadow-sidebar`, 5px inner padding.
- **Nav row:** `rounded-2lg p-2`, 20px icon (`foreground-icon-secondary`) + label `text-body-medium text-text-secondary`, gap 8.
  Collapsed row is 36 px wide. Hover: soft fill.
- **Selected row:** accent gradient `from-accent-500 to-accent-600`, `shadow-nav-selected`, icon and label **white**.
- **Sub-items:** `ps-9`, `py-[5px]`, `text-body-medium text-text-secondary`; trailing note in a `rounded-sm` neutral chip, `text-caption-1-medium`.
- **Section label:** 11px medium uppercase `text-text-tertiary`; sections 16px apart; collapsed = a 1px divider.
- **Tab strip** (Home / Chat / Team style): pill track `rounded-[18px] bg-background-tertiary-default`, 32px thumbs, 20px icons.
- Counts in nav: BoardUI `Counter`. Shortcut hints: `Kbd`. Tooltips: BoardUI `Tooltip`. Motion 150–300 ms, respects `prefers-reduced-motion`.

## 8. Shape, shadow, spacing

Radius (BoardUI): **`rounded-3xl` 24px sidebar shell only** · **`rounded-2xl` 16px every content card / board / popover (stat, chart, calendar)** · `rounded-2-5xl` 20px large inset panels (kanban columns) · 14px compact menus · **`rounded-2lg` 10px controls and tiles inside a card** (buttons, inputs, selects, footer bands). Inner radius is always smaller than the card around it. Shadows: `shadow-xs`
controls, `shadow-dropdown` menus, `shadow-sidebar`, existing `shadow-spa-*` for cards/modals. Spacing in a 4px grid
(`gap-1/2/4`, `p-2`). Z-index: semantic tokens (CLAUDE.md). Layers: BoardUI menus `z-110` sit above modals.

## 8a. Page layout: no boxes (BoardUI look)

- **The page is white (`bg-surface-dim`). Only the sidebar floats as a card.** No bordered / rounded frame around the content
  area, no second box around a page's main body (table, list). Content sits directly on the page.
- Structure comes from **space, type and hairlines** (`border-separator-border`), not from nesting cards in cards.
- A card (`rounded-2xl`, soft fill) is for a **small, separate unit of content** only: a stat, a chart, a profile summary. Never for the whole page body.
- The calendar grid is the one body that stays inside its own white board (`rounded-2xl`, the BoardUI content-card curve, 1px border, soft shadow), directly on the white page. The page frame around it is gone.
- Page header: breadcrumb or title on the left, actions (bell, Filters, primary button) on the right, on the page itself. **One header row, no empty band above the toolbar:** a page puts its toolbar into the header row through `#app-header-slot` (the calendar does; its controls, then the bell at the far right). Only the page's own content sits below.
- Applies to every page. A new page that draws a frame around its body is rejected in review.

## 9. Review checklist (every UI PR)

- [ ] `grep -nE "#[0-9a-fA-F]{3,8}|(bg|text|border)-(gray|green|red|blue|slate|zinc)-|text-(xs|sm|base|lg)\b" <changed files>` is empty.
- [ ] Buttons: `components/ui/Button`, one `primary`, sizes per §4, no colour classes.
- [ ] Dropdowns/inputs: BoardUI look per §5; icons only at §6 sizes.
- [ ] No frame or box around the page body (§8a).
- [ ] Checked open (every menu, sheet, tooltip) at 1440 px and 390 px.

## 10. Known gaps (code still behind this file)

Tracked as follow-up tickets, not silently ignored:
- `components/ui/CustomSelect.jsx` still uses raw `border-gray-200`, `text-sm`, `text-primary` and a 40px trigger; it is not yet BoardUI's `Select`.
- BoardUI `input`, `select`, `dropdown`, `popover` are not installed in `src/components/base/` yet (only buttons, badges, tooltip, kbd, date-picker). Existing inputs (`PanelFormKit`, `PhoneField`) hand-roll their fields.
- Un-ported screens still use `text-sm` and hand-rolled `<button>`s: ~1,120 raw `<button>` in 281 files vs 57 files using `components/ui/Button` (audit 2026-12-10).
- Radii: dialogs (`ModalShell`, desktop `BottomSheet`) and the calendar hover card are on the scale; `--radius-spa` (6px) / `--radius-spa-lg` (8px) tokens are still the old values elsewhere.
