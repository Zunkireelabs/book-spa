// PREVIEW ONLY (docs/mockups). The AI Assistant panel in the look of BoardUI's AI Chat template (thread, steps card, thinking, pill composer),
// kept SMALL: the same 400px side panel the app has now, no sidebar, no code panel. Built on installed BoardUI parts (Button, Chip, AgentThinking). Sample data. Not imported by the app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiBuilding2Line, RiCalendarLine, RiSparklingLine, RiAddLine, RiCheckLine, RiCloseLine, RiFullscreenLine, RiMicLine, RiArrowUpLine, RiArrowDownSLine, RiHistoryLine, RiLoader4Line, RiThumbUpLine, RiThumbDownLine, RiFileCopyLine, RiHome5Line, RiGroupLine, RiSearchLine, RiLightbulbLine, RiUserLine, RiTimeLine, RiMoneyDollarCircleLine, RiArrowLeftSLine, RiChat3Line } from "@remixicon/react";
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { Button } from "@/components/base/buttons/button";
import { ComposerLoader } from "@/components/application/composer-loader/composer-loader";
import { AgentThinking } from "@/components/application/agent-thinking/agent-thinking";
import { Kbd } from "@/components/base/kbd/kbd";
import { Chip } from "@/components/base/badges/chip";
import { cx } from "@/utils/cx";
import { CONVOS, ConvoList, Thread, Side, SRC, type Src } from "./inboxParts";

const STARTERS = ["Who is free at 4pm today?", "Unpaid bookings this week", "Today's sales so far"];

/* The composer block from the template: the pill (+ attach, text, model picker, mic, round send), lit by the light band while the assistant works,
   and a status bar under it: which branch it reads, the period, the mode, and how full the chat's memory is. */
function ContextRing({ pct }: { pct: number }) {
  const r = 6, c = 2 * Math.PI * r;
  return <span className="flex items-center gap-1.5 rounded-full bg-background-tertiary-default px-2 py-0.5 text-body-regular text-text-secondary"><svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden><circle cx="8" cy="8" r={r} fill="none" strokeWidth="2" className="stroke-border-button-default" /><circle cx="8" cy="8" r={r} fill="none" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} className="stroke-text-secondary" /></svg>{pct}%</span>;
}
/* One picker used four times (model, branch, period, mode): a small trigger and the house Dropdown menu. Picking changes the label (sample only). */
function Pick({ icon: I, options, start, className, tone = "plain", align = "start", chevron = true }: { chevron?: boolean; align?: "start" | "end"; icon?: typeof RiBuilding2Line; options: string[]; start: string; className?: string; tone?: "plain" | "fill" }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(start);
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <DropdownTrigger aria-label={v} className={cx("flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-body-regular text-text-secondary hover:bg-background-primary-hover", tone === "fill" && "bg-background-secondary-default px-2 hover:bg-background-tertiary-default", open && "bg-background-primary-active", className)}>
        {I && <I className="size-4" aria-hidden />}{v}{chevron && <RiArrowDownSLine className="size-3.5" aria-hidden />}
      </DropdownTrigger>
      <DropdownPopover aria-label={v} placement={align === "end" ? "bottom end" : "bottom start"} className="w-[200px] p-2"><DropdownGroup>{options.map((o) => <DropdownItem key={o} onSelect={() => { setV(o); setOpen(false); }} className="px-2 py-1.5"><span className={cx("truncate text-body-medium", o === v ? "text-primary" : "text-text-primary")}>{o}</span></DropdownItem>)}</DropdownGroup></DropdownPopover>
    </Dropdown>
  );
}

function Composer({ busy, className }: { busy?: boolean; className?: string }) {
  return (
    <div className={cx("flex flex-col gap-2.5 rounded-[20px] bg-background-secondary-default p-2", className)}>
      <ComposerLoader active={busy}>
        <div className="flex items-center gap-1.5 py-1.5 pl-2 pr-1.5">
          <Button variant="ghost" size="small" iconOnly leadingIcon={RiAddLine} aria-label="Attach" />
          <input aria-label="Message the Assistant" placeholder="Ask me anything" className="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-regular text-text-primary shadow-none outline-none placeholder:text-text-tertiary" />
          <Pick tone="fill" align="end" start="Fable 5" options={["Fable 5", "Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]} />
          <Button variant="ghost" size="small" iconOnly leadingIcon={RiMicLine} aria-label="Dictate" />
          <Button size="small" iconOnly leadingIcon={RiArrowUpLine} aria-label="Send" className="rounded-full" />
        </div>
      </ComposerLoader>
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-1"><Pick chevron={false} icon={RiBuilding2Line} start="Lazimpat" options={["Lazimpat", "Patan", "All branches"]} /><Pick chevron={false} icon={RiCalendarLine} start="Today" options={["Today", "This week", "This month", "Last month"]} /></div>
        <div className="flex shrink-0 items-center gap-2"><Pick chevron={false} icon={RiSparklingLine} align="end" start="Ask" options={["Ask", "Agent"]} /><ContextRing pct={57} /></div>
      </div>
    </div>
  );
}

/* Steps card (the template's "4 steps left"): what the assistant is doing while it works. */
function Steps() {
  const steps: [string, "done" | "now" | "todo"][] = [["Read today's bookings", "done"], ["Check staff hours", "now"], ["Match free slots at 4pm", "todo"]];
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl border border-border-button-default bg-background-primary-default p-2.5">
      <p className="flex items-center gap-2 px-1 pb-1 text-body-medium text-text-secondary"><RiLoader4Line className="size-4 animate-spin" aria-hidden />2 steps left</p>
      {steps.map(([t, s]) => (
        <p key={t} className={cx("flex items-center gap-2 rounded-lg px-1 py-1 text-body-regular", s === "now" && "bg-background-secondary-default text-text-primary", s === "done" && "text-text-tertiary line-through", s === "todo" && "text-text-secondary")}>
          <span className={cx("grid size-4 shrink-0 place-items-center rounded-full", s === "done" ? "bg-background-tertiary-default" : "border border-border-button-default")}>{s === "done" && <RiCheckLine className="size-3 text-text-secondary" aria-hidden />}{s === "now" && <RiLoader4Line className="size-3 animate-spin" aria-hidden />}</span>{t}
        </p>
      ))}
    </div>
  );
}

const User = ({ children }: { children: React.ReactNode }) => <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-background-tertiary-default px-3.5 py-2.5 text-body-regular text-text-primary">{children}</div>;

function Header({ title }: { title: string }) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 border-b border-separator-border pl-4 pr-2">
      <b className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{title}</b>
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiAddLine} aria-label="New chat" />
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiHistoryLine} aria-label="Past chats" />
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiFullscreenLine} aria-label="Expand" />
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiCloseLine} aria-label="Close" />
    </div>
  );
}

function Frame({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption-1-regular text-text-tertiary">{label}</p>
      <div className="flex h-[min(720px,calc(100vh-300px))] min-h-[480px] w-[400px] flex-col overflow-hidden rounded-[20px] border border-border-button-default bg-background-primary-default">{children}</div>
    </div>
  );
}

/* 1 · A new chat: the welcome, the three starter questions, the composer. */
const NewChat = () => (
  <Frame label="1 · New chat">
    <Header title="New chat" />
    <div className="flex flex-1 flex-col px-4 pb-3">
      <div className="flex flex-1 flex-col justify-center gap-5">
        <div className="flex flex-col items-start gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-background-secondary-default text-primary"><RiSparklingLine className="size-5" aria-hidden /></span>
          <div><p className="text-title-2-medium text-text-primary">Hi Sami, how can I help?</p><p className="mt-1 text-body-regular text-text-secondary">Ask about bookings, staff, sales or customers.</p></div>
        </div>
        <div className="flex flex-col gap-1.5">
          <p className="px-1 text-caption-1-regular text-text-tertiary">Try asking</p>
          {STARTERS.map((q) => <button key={q} type="button" className="flex items-center justify-between gap-2 rounded-xl border border-border-button-default bg-background-primary-default px-3.5 py-2.5 text-start text-body-regular text-text-primary hover:bg-background-primary-hover">{q}<RiArrowUpLine className="size-4 rotate-45 text-text-tertiary" aria-hidden /></button>)}
        </div>
      </div>
      <Composer />
    </div>
  </Frame>
);

/* 2 · Working: the user's bubble, the steps card, the thinking line. */
const Working = () => (
  <Frame label="2 · Working on an answer">
    <Header title="Who is free at 4pm today?" />
    <div className="flex flex-1 flex-col justify-end gap-4 overflow-y-auto px-4 py-4">
      <User>Who is free at 4pm today?</User>
      <Steps />
      <AgentThinking variant="infinity" label="Thinking" />
    </div>
    <div className="shrink-0 p-3"><Composer busy /></div>
  </Frame>
);

/* 3 · The answer: plain text (no bubble), feedback actions, follow-up chips. */
const Answer = () => {
  const [liked, setLiked] = useState<"up" | "down" | null>(null);
  return (
    <Frame label="3 · The answer">
      <Header title="Who is free at 4pm today?" />
      <div className="flex flex-1 flex-col justify-end gap-4 overflow-y-auto px-4 py-4">
        <User>Who is free at 4pm today?</User>
        <div className="flex flex-col gap-2 text-body-regular text-text-primary">
          <p>At 4pm, 3 staff are free at Lazimpat Studio:</p>
          <ul className="list-disc ps-5"><li>QC Demo Asha</li><li>Tara G.</li><li>Sami R.</li></ul>
          <div className="flex items-center gap-0.5 text-text-tertiary">
            <Button variant="ghost" size="small" iconOnly leadingIcon={RiFileCopyLine} aria-label="Copy" />
            <Button variant="ghost" size="small" iconOnly leadingIcon={RiThumbUpLine} aria-label="Good answer" aria-pressed={liked === "up"} onClick={() => setLiked("up")} className={liked === "up" ? "bg-background-tertiary-default" : ""} />
            <Button variant="ghost" size="small" iconOnly leadingIcon={RiThumbDownLine} aria-label="Bad answer" aria-pressed={liked === "down"} onClick={() => setLiked("down")} className={liked === "down" ? "bg-background-tertiary-default" : ""} />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5"><button type="button" className="rounded-full border border-border-button-default px-3 py-1 text-body-regular text-text-primary hover:bg-background-primary-hover">Book Asha at 4pm</button><button type="button" className="rounded-full border border-border-button-default px-3 py-1 text-body-regular text-text-primary hover:bg-background-primary-hover">Who is free at 5pm?</button></div>
      </div>
      <div className="shrink-0 p-3"><Composer /></div>
    </Frame>
  );
};


/* 4 · Full page: the chat history on the left (like ChatGPT / the BoardUI AI Chat template), the same panel design on the right. */
const RECENTS: [string, [string, string][]][] = [
  ["Today", [["Who is free at 4pm today?", "now"], ["Today's sales so far", "2h"]]],
  ["Yesterday", [["Unpaid bookings this week", "1d"], ["Top customers in Patan", "1d"]]],
  ["Earlier", [["Staff hours, last month", "4d"], ["Refunds by branch", "6d"], ["Gift voucher balance", "9d"]]],
];
type Mode = "assistant" | "messages" | "team";
/* The app's left menu has three tabs: Home, Assistant, Team (Staff, Attendance, Payroll). Customer messages live INSIDE the Assistant tab, as one row under "Suggestions". */
function HistorySidebar({ mode, setMode, convo, setConvo }: { mode: Mode; setMode: (m: Mode) => void; convo: string; setConvo: (id: string) => void }) {
  const [on, setOn] = useState("Who is free at 4pm today?");
  const tab = mode === "team" ? "team" : "assistant";
  const row = "flex items-center gap-2 rounded-lg px-2 py-1.5 text-body-medium text-text-secondary hover:bg-background-primary-hover";
  return (
    <aside className="flex w-[272px] shrink-0 flex-col gap-3 rounded-[20px] bg-background-secondary-default p-3">
      <div className="flex items-center justify-between gap-1 rounded-full bg-background-tertiary-default p-1">
        {([[RiHome5Line, "Home", "home"], [RiSparklingLine, "Assistant", "assistant"], [RiGroupLine, "Team", "team"]] as const).map(([I, label, k]) => (
          <button key={k} type="button" aria-label={label} title={label} disabled={k === "home"} onClick={() => k !== "home" && setMode(k)} className={cx("flex h-8 items-center justify-center gap-1.5 rounded-full text-text-secondary", tab === k ? "flex-[2] bg-background-primary-default text-body-medium text-text-primary shadow-xs" : "flex-1")}><I className="size-[18px]" aria-hidden />{tab === k && label}</button>
        ))}
      </div>
      {mode === "team" ? (
        <div className="flex flex-col gap-0.5">{[[RiUserLine, "Staff"], [RiTimeLine, "Attendance"], [RiMoneyDollarCircleLine, "Payroll"]].map(([I, l]) => <span key={l as string} className={row}><span className="grid size-6 place-items-center">{(I as typeof RiUserLine)({ className: "size-[18px]" })}</span>{l as string}</span>)}</div>
      ) : mode === "messages" ? (
        <>
          <button type="button" onClick={() => setMode("assistant")} className={cx(row, "text-text-primary")}><RiArrowLeftSLine className="size-5" aria-hidden />Customer messages<Chip variant="caption" className="ms-auto">19</Chip></button>
          <label className="flex h-9 items-center gap-2 rounded-full bg-background-tertiary-default px-3 text-body-regular text-text-secondary"><RiSearchLine className="size-4" aria-hidden /><input aria-label="Search customers" placeholder="Search customers" className="min-w-0 flex-1 border-0 bg-transparent p-0 shadow-none outline-none placeholder:text-text-secondary" /></label>
          <div className="flex flex-wrap gap-1.5">{(Object.keys(SRC) as Src[]).map((s) => { const J = SRC[s].icon; return <Chip key={s} variant="caption" color="neutral" className="gap-1"><J className="size-3" aria-hidden />{s}</Chip>; })}</div>
          <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto"><ConvoList on={convo} onPick={setConvo} /></div>
        </>
      ) : (
        <>
          <label className="flex h-9 items-center gap-2 rounded-full bg-background-tertiary-default px-3 text-body-regular text-text-secondary"><RiSearchLine className="size-4" aria-hidden /><input aria-label="Search chats" placeholder="Search chats" className="min-w-0 flex-1 border-0 bg-transparent p-0 shadow-none outline-none placeholder:text-text-secondary" /><Kbd>⌘K</Kbd></label>
          <div className="flex flex-col gap-0.5">
            <button type="button" className={cx(row, "text-text-primary")}><span className="grid size-6 place-items-center rounded-md bg-background-primary-default text-primary"><RiAddLine className="size-4" aria-hidden /></span>New chat<Kbd className="ms-1">⌘J</Kbd></button>
            <button type="button" className={row}><span className="grid size-6 place-items-center"><RiLightbulbLine className="size-[18px]" aria-hidden /></span>Suggestions<Chip variant="caption" className="ms-1">3</Chip></button>
            <button type="button" onClick={() => setMode("messages")} className={row}><span className="grid size-6 place-items-center"><RiChat3Line className="size-[18px]" aria-hidden /></span>Customer messages<span className="ms-auto grid min-w-5 place-items-center rounded-full bg-primary px-1 text-caption-1-semibold text-white">2</span></button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
            {RECENTS.map(([g, rows]) => (
              <div key={g} className="flex flex-col gap-0.5">
                <p className="px-2 pb-1 text-caption-1-regular text-text-tertiary">{g}</p>
                {rows.map(([t, w]) => (
                  <button key={t} type="button" onClick={() => setOn(t)} className={cx("flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-start text-body-regular", on === t ? "bg-background-tertiary-default text-text-primary" : "text-text-secondary hover:bg-background-primary-hover")}><span className="truncate">{t}</span><span className="shrink-0 text-caption-1-regular text-text-tertiary">{w}</span></button>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
const FullPage = () => {
  const [mode, setMode] = useState<Mode>("assistant");
  const [convo, setConvo] = useState("1");
  const c = CONVOS.find((x) => x.id === convo)!;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption-1-regular text-text-tertiary">4 · Full page · the Assistant tab has a "Customer messages" row under Suggestions; click it to open the inbox inside the Assistant (Team keeps Staff, Attendance, Payroll)</p>
      <div className="flex h-[720px] w-full max-w-[1280px] gap-2.5 overflow-hidden rounded-[24px] border border-border-button-default bg-background-primary-default p-2.5">
        <HistorySidebar mode={mode} setMode={setMode} convo={convo} setConvo={setConvo} />
        {mode !== "messages" ? (
          <div className="flex min-w-0 flex-1 flex-col rounded-[20px] bg-background-secondary-default p-2.5">
            {mode === "team" ? <p className="m-auto text-body-regular text-text-tertiary">Team screens (unchanged)</p> : <>
            <div className="flex shrink-0 items-center justify-between gap-2 px-1 pb-2"><span className="truncate rounded-full bg-background-primary-default px-3 py-1.5 text-body-medium text-text-primary shadow-xs">Who is free at 4pm today?</span><Button variant="ghost" size="small" iconOnly leadingIcon={RiHistoryLine} aria-label="Chat details" /></div>
            <div className="mx-auto flex w-full max-w-[640px] flex-1 flex-col justify-end gap-4 overflow-y-auto px-3 py-3">
              <User>Who is free at 4pm today?</User>
              <div className="flex flex-col gap-2 text-body-regular text-text-primary"><p>At 4pm, 3 staff are free at Lazimpat Studio:</p><ul className="list-disc ps-5"><li>QC Demo Asha</li><li>Tara G.</li><li>Sami R.</li></ul></div>
            </div>
            <div className="mx-auto w-full max-w-[640px] shrink-0 px-3 pb-1"><Composer className="bg-background-primary-default shadow-xs" /></div>
            </>}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 gap-2.5"><Thread c={c} /><Side c={c} compact /></div>
        )}
      </div>
    </div>
  );
};

createRoot(document.getElementById("root")!).render(
  <div className="min-h-screen bg-[#EBEBEB] p-6 pb-72">
    <p className="mb-4 text-caption-1-regular text-text-tertiary">PREVIEW · for approval · nothing is wired into the app · same 400px side panel as today, in the BoardUI AI Chat look</p>
    <div className="flex flex-wrap items-start gap-6"><NewChat /><Working /><Answer /></div>
    <div className="mt-8"><FullPage /></div>
  </div>,
);
