// The Assistant panel's parts in the approved mockup look (docs/mockups/assistant.tsx): header, welcome, composer with its status bar.
// The model, branch, period and mode pickers only change their label for now: the Assistant still answers from canned replies.
import { useState } from "react";
import { RiBuilding2Line, RiCalendarLine, RiSparklingLine, RiAddLine, RiCloseLine, RiHistoryLine, RiArrowUpLine as RiSendUp, RiFullscreenLine, RiFullscreenExitLine, RiMicLine, RiArrowUpLine, RiArrowDownSLine } from "@remixicon/react";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { Button } from "@/components/base/buttons/button";
import { ComposerLoader } from "@/components/application/composer-loader/composer-loader";
import { cx } from "@/utils/cx";

/* The composer block from the template: the pill (+ attach, text, model picker, mic, round send), lit by the light band while the assistant works,
   and a status bar under it: which branch it reads, the period, the mode, and how full the chat's memory is. */
function ContextRing({ pct }: { pct: number }) {
  const r = 6, c = 2 * Math.PI * r;
  return <span className="flex items-center gap-1.5 rounded-full bg-background-tertiary-default px-2 py-0.5 text-body-regular text-text-secondary"><svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden><circle cx="8" cy="8" r={r} fill="none" strokeWidth="2" className="stroke-border-button-default" /><circle cx="8" cy="8" r={r} fill="none" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} className="stroke-text-secondary" /></svg>{pct}%</span>;
}
/* One picker used four times (model, branch, period, mode): a small trigger and the house Dropdown menu. Picking changes the label (sample only). */
function Pick({ icon: I, options, start, className, tone = "plain", align = "start", chevron = true, iconOnlyPhone = false }: { iconOnlyPhone?: boolean; chevron?: boolean; align?: "start" | "end"; icon?: typeof RiBuilding2Line; options: string[]; start: string; className?: string; tone?: "plain" | "fill" }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(start);
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <DropdownTrigger aria-label={v} className={cx("flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-body-regular text-text-secondary hover:bg-background-primary-hover", tone === "fill" && "bg-background-secondary-default px-2 hover:bg-background-tertiary-default", open && "bg-background-primary-active", className)}>
        {I && <I className="size-4" aria-hidden />}<span className={iconOnlyPhone ? "max-sm:sr-only" : undefined}>{v}</span>{chevron && <RiArrowDownSLine className="size-3.5" aria-hidden />}
      </DropdownTrigger>
      <DropdownPopover aria-label={v} placement={align === "end" ? "bottom end" : "bottom start"} className="w-[180px] p-1.5"><DropdownGroup>{options.map((o) => <DropdownItem key={o} onSelect={() => { setV(o); setOpen(false); }} className="px-2 py-1.5"><span className={cx("truncate text-body-medium", o === v ? "text-primary" : "text-text-primary")}>{o}</span></DropdownItem>)}</DropdownGroup></DropdownPopover>
    </Dropdown>
  );
}

export function AssistantComposer({ busy, className, onSend }: { busy?: boolean; className?: string; onSend: (text: string) => void }) {
  const [value, setValue] = useState("");
  const submit = (e: React.FormEvent) => { e.preventDefault(); const t = value.trim(); if (t && !busy) { onSend(t); setValue(""); } };
  return (
    <div className={cx("flex flex-col gap-1.5 rounded-[20px] bg-background-secondary-default p-2 pb-1", className)}>
      <ComposerLoader active={busy} surface={false}>
        <form onSubmit={submit} className="flex min-h-12 items-center gap-1.5 py-1.5 pl-2 pr-1.5">
          <Button type="button" variant="ghost" size="small" iconOnly leadingIcon={RiAddLine} aria-label="Attach" className="max-sm:hidden" />
          <input value={value} onChange={(e) => setValue(e.target.value)} disabled={busy} autoComplete="off" aria-label="Message the Assistant" placeholder="Ask anything" className="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-regular text-text-primary shadow-none outline-none placeholder:text-text-tertiary focus:!border-0 focus:!outline-none focus:!shadow-none focus:!ring-0" />
          <Pick tone="fill" align="end" start="Fable 5" options={["Fable 5", "Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]} />
          <Button type="button" variant="ghost" size="small" iconOnly leadingIcon={RiMicLine} aria-label="Dictate" className="max-sm:hidden" />
          <Button type="submit" size="small" iconOnly leadingIcon={RiArrowUpLine} aria-label="Send" disabled={busy || !value.trim()} className="rounded-full" />
        </form>
      </ComposerLoader>
      <div className="flex items-center justify-between gap-x-2 px-1">
        <div className="flex min-w-0 items-center gap-1"><Pick iconOnlyPhone chevron={false} icon={RiBuilding2Line} start="Lazimpat" options={["Lazimpat", "Patan", "All branches"]} /><Pick iconOnlyPhone chevron={false} icon={RiCalendarLine} start="Today" options={["Today", "This week", "This month", "Last month"]} /></div>
        <div className="flex shrink-0 items-center gap-2"><Pick iconOnlyPhone chevron={false} icon={RiSparklingLine} align="end" start="Ask" options={["Ask", "Agent"]} /><ContextRing pct={57} /></div>
      </div>
    </div>
  );
}


export function AssistantHeader({ title, expanded, onNew, onHistory, onExpand, onClose }: { title: string; expanded: boolean; onNew: () => void; onHistory?: () => void; onExpand: () => void; onClose: () => void }) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 border-b border-separator-border pl-4 pr-2">
      <b className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{title}</b>
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiAddLine} aria-label="New chat" onClick={onNew} />
      {onHistory && <Button variant="ghost" size="small" iconOnly leadingIcon={RiHistoryLine} aria-label="Past chats" onClick={onHistory} />}
      <Button variant="ghost" size="small" iconOnly leadingIcon={expanded ? RiFullscreenExitLine : RiFullscreenLine} aria-label={expanded ? "Collapse" : "Expand"} onClick={onExpand} />
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiCloseLine} aria-label="Close" onClick={onClose} />
    </div>
  );
}

export function AssistantWelcome({ name, left = false }: { name: string; left?: boolean }) {
  return (
    <div className={cx("flex flex-col", left ? "items-start text-start" : "items-center text-center")}>
      <div className={cx("flex flex-col gap-3", left ? "items-start" : "items-center")}>
        <span className="grid size-10 place-items-center rounded-xl bg-background-secondary-default text-primary"><RiSparklingLine className="size-5" aria-hidden /></span>
        <div><p className="text-title-2-medium text-text-primary">Hi {name}, how can I help?</p><p className="mt-1 text-body-regular text-text-secondary">Ask about bookings, staff, sales or customers.</p></div>
      </div>
    </div>
  );
}

/* "Try asking": the starter questions as rows (the docked panel's new chat). */
export function AssistantStarters({ questions, onPick }: { questions: string[]; onPick: (q: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="px-1 text-caption-1-regular text-text-tertiary">Try asking</p>
      {questions.map((q) => <button key={q} type="button" onClick={() => onPick(q)} className="flex items-center justify-between gap-2 rounded-xl border border-border-button-default bg-background-primary-default px-3.5 py-2.5 text-start text-body-regular text-text-primary hover:bg-background-primary-hover">{q}<RiSendUp className="size-4 rotate-45 text-text-tertiary" aria-hidden /></button>)}
    </div>
  );
}
