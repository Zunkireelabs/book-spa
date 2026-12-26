// PREVIEW ONLY (docs/mockups). The chat bubble on a spa's marketplace page, on the installed BoardUI Button and Input.
// The page behind it is a rough stand-in, not the real marketplace page. Sample data. Not imported by any app.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RiChat3Line, RiCloseLine, RiSendPlaneFill, RiStarFill, RiMapPinLine, RiErrorWarningLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { cx } from "@/utils/cx";

const SPA = "Nuad Thai Spa";
type Step = "closed" | "start" | "chat" | "reply" | "failed";
const STEPS: [Step, string][] = [["closed", "1 · Bubble"], ["start", "2 · First message"], ["chat", "3 · Sent"], ["reply", "4 · Spa replied"], ["failed", "5 · Not sent"]];

function Bubble({ mine, children, note }: { mine?: boolean; children: React.ReactNode; note: string }) {
  return (
    <div className={cx("flex max-w-[82%] flex-col gap-1", mine ? "ms-auto items-end" : "items-start")}>
      <div className={cx("rounded-2xl px-3.5 py-2.5 text-body-regular", mine ? "rounded-br-md bg-primary text-white" : "rounded-bl-md bg-background-secondary-default text-text-primary")}>{children}</div>
      <span className="text-caption-1-regular text-text-tertiary">{note}</span>
    </div>
  );
}

function Panel({ step, go }: { step: Step; go: (s: Step) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const first = step === "start";
  const ready = text.trim() && (!first || (name.trim() && phone.trim()));
  return (
    <section role="dialog" aria-label={`Message ${SPA}`} className="fixed bottom-24 right-6 z-10 flex h-[540px] max-h-[calc(100dvh-7rem)] w-[360px] flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-2xl max-sm:inset-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:rounded-none">
      <header className="flex items-center justify-between gap-3 bg-primary px-4 py-3 text-white">
        <div className="min-w-0"><b className="block truncate text-body-medium">{SPA}</b><span className="block text-caption-1-regular opacity-85">Replies appear here</span></div>
        <button type="button" aria-label="Close chat" onClick={() => go("closed")} className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-white/15"><RiCloseLine className="size-5" aria-hidden /></button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 [&>:first-child]:mt-auto">
        {first ? (
          <>
            <Bubble note={SPA}>Hi! Ask us about treatments, prices or times.</Bubble>
            <Input label="Your name" placeholder="Full name" value={name} onChange={setName} />
            <Input label="Phone number" placeholder="98XXXXXXXX" value={phone} onChange={setPhone} />
            <p className="text-caption-1-regular text-text-tertiary">{SPA} will see your name, number and messages. <a href="#" className="text-primary underline">Privacy policy</a></p>
          </>
        ) : (
          <>
            <Bubble mine note={step === "failed" ? "" : "Sent · 4:02pm"}>Hi! Can I book a 60 min massage tomorrow at 4pm?</Bubble>
            {step === "chat" && <p className="text-center text-caption-1-regular text-text-tertiary">You can close this. The reply will be here when you come back on this device.</p>}
            {step === "reply" && <Bubble note={`${SPA} · 4:05pm`}>Yes, 4pm is free. You can book it from this page.</Bubble>}
            {step === "failed" && <p role="alert" className="flex items-center justify-end gap-1.5 text-caption-1-regular text-text-error-primary"><RiErrorWarningLine className="size-4" aria-hidden />Not sent. <button type="button" onClick={() => go("chat")} className="underline">Try again</button></p>}
          </>
        )}
      </div>
      <form className="flex items-center gap-2 border-t border-separator-border p-3" onSubmit={(e) => { e.preventDefault(); if (ready) { setText(""); go("chat"); } }}>
        <input aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message" className="h-10 min-w-0 flex-1 rounded-full border border-border-button-default bg-background-primary-default px-4 text-body-regular text-text-primary outline-none focus:border-primary" />
        <Button type="submit" iconOnly leadingIcon={RiSendPlaneFill} aria-label="Send" className="rounded-full bg-primary text-white" isDisabled={!ready} />
      </form>
    </section>
  );
}

function Page() {
  const [step, setStep] = useState<Step>("closed");
  return (
    <div className="min-h-dvh pb-24">
      <nav aria-label="Preview states" className="flex gap-1.5 overflow-x-auto border-b border-separator-border bg-background-secondary-default px-4 py-2">
        {STEPS.map(([s, l]) => <Button key={s} size="small" variant={step === s ? "primary" : "secondary"} onClick={() => setStep(s)} className="shrink-0">{l}</Button>)}
      </nav>
      <main className="mx-auto flex max-w-5xl flex-col gap-5 p-5">
        <div className="h-56 rounded-2xl bg-background-tertiary-default max-sm:h-40" />
        <div><h1 className="text-title-2-medium text-text-primary">{SPA}</h1><p className="flex items-center gap-3 text-body-regular text-text-secondary"><span className="flex items-center gap-1"><RiStarFill className="size-4" aria-hidden />4.9</span><span className="flex items-center gap-1"><RiMapPinLine className="size-4" aria-hidden />Lazimpat</span></p></div>
        {["Traditional Thai massage · 60 min", "Deep tissue · 60 min", "Foot reflexology · 45 min"].map((s) => <div key={s} className="flex items-center justify-between gap-3 rounded-2xl border border-separator-border p-4"><span className="text-body-medium text-text-primary">{s}</span><Button size="small" variant="secondary">Book</Button></div>)}
      </main>
      {step !== "closed" && <Panel step={step} go={setStep} />}
      <button type="button" aria-label={step === "closed" ? "Message the spa" : "Close chat"} onClick={() => setStep(step === "closed" ? "start" : "closed")} className={cx("fixed bottom-6 right-6 flex h-14 items-center gap-2 rounded-full bg-primary px-5 text-body-medium text-white shadow-lg", step !== "closed" && "max-sm:hidden")}>
        {step === "closed" ? <><RiChat3Line className="size-5" aria-hidden />Message us</> : <RiCloseLine className="size-5" aria-hidden />}
      </button>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
