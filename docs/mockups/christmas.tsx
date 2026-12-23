// PREVIEW ONLY (docs/mockups). Christmas touches for approval: (1) a small Santa cap on the real Zennly logo wherever it shows, (2) light snow falling over the chat.
// The logo and the chat messages are the real asset / installed BoardUI AgentMessage. The cap and the snow are DRAWN here (SVG + CSS), there is no installed part for them.
// Sample data. Not imported by any app.
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { RiMenuLine } from "@remixicon/react";
import logo from "../../src/assets/brand/zennly-logo.png";
import { AgentMessage } from "@/components/application/agent-chat/agent-chat-message";
import { cx } from "@/utils/cx";

/* The logo with a small cap sitting on the top-left of the "z". `h` is the logo height in px; the cap is ~45% of it, tilted, so it stays small. */
function XmasLogo({ h, cap = true }: { h: number; cap?: boolean }) {
  const c = Math.round(h * 0.7);
  return (
    <span className="relative inline-block" style={{ height: h, marginTop: cap ? c * 0.4 : 0 }}>
      <img src={logo} alt="Zennly" style={{ height: h }} className="block w-auto" />
      {cap && <Glitter spots={[[-8, -45, 0], [105, 5, 0.6], [60, -30, 1.1]]} />}
      {cap && (
        <svg viewBox="0 0 40 34" width={c} height={c * 0.85} aria-hidden className="absolute" style={{ left: -c * 0.05, top: -c * 0.5, transform: "rotate(-14deg)" }}>
          <path d="M5 28 C5 12 15 3 29 5 C27 9 28 13 35 17 C37 20 36 24 35 28 Z" fill="#d92d2d" />
          <rect x="2" y="24" width="35" height="8" rx="4" fill="#fff" />
          <circle cx="31" cy="6" r="4.2" fill="#fff" />
        </svg>
      )}
    </span>
  );
}

/* Light snow: CSS only, 28 flakes, pointer-events none, off for "reduce motion". Sits over the chat, never over the composer text. */
function Snow({ n = 70 }: { n?: number }) {
  const flakes = useMemo(() => Array.from({ length: n }, (_, i) => {
    const s = 4 + ((i * 7) % 7);
    return { left: `${(i * 61.8) % 100}%`, size: s, dur: 5 + ((i * 5) % 7), delay: -((i * 3) % 12), drift: `${((i % 5) - 2) * 14}px`, o: 0.55 + ((i % 4) * 0.12) };
  }), [n]);
  return (
    <div className="snow" aria-hidden>
      {flakes.map((f, i) => <i key={i} style={{ left: f.left, width: f.size, height: f.size, opacity: f.o, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s`, ["--drift" as string]: f.drift }} />)}
    </div>
  );
}

/* Gold twinkling glitter at fixed spots (percent of the box). */
function Glitter({ spots }: { spots: [number, number, number][] }) {
  return <>{spots.map(([x, y, d], i) => <span key={i} className="sparkle" aria-hidden style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }} />)}</>;
}
/* A string of blinking coloured lights along the top edge. */
function Lights() {
  const cols = ["#e03b3b", "#2fa84f", "#f2b01e", "#3b82e0"];
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-between px-3" aria-hidden>
      {Array.from({ length: 14 }, (_, i) => <span key={i} className="bulb" style={{ color: cols[i % 4], animationDelay: `${(i % 5) * 0.28}s`, marginTop: i % 2 ? 4 : 0 }} />)}
    </div>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => <p className="mb-2 text-caption-1-medium uppercase tracking-wide text-text-secondary">{children}</p>;

function App() {
  const [on, setOn] = useState(true);
  return (
    <div className="mx-auto max-w-[1100px] space-y-8 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-title-2-medium text-text-primary">Christmas touches · preview</h1>
        <label className="flex items-center gap-2 text-body-regular text-text-secondary"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Christmas on</label>
      </div>

      <section>
        <Label>1 · Logo with a small cap (same place the logo is today)</Label>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl bg-[#f6f6f5] p-5"><p className="mb-3 text-caption-1-regular text-text-tertiary">Sidebar header</p><XmasLogo h={34} cap={on} /></div>
          <div className="rounded-2xl border border-separator-border bg-white p-5"><p className="mb-3 text-caption-1-regular text-text-tertiary">Login / org finder (large)</p><XmasLogo h={56} cap={on} /></div>
          <div className="rounded-2xl border border-separator-border bg-white p-3"><p className="mb-3 text-caption-1-regular text-text-tertiary">Phone header</p>
            <div className="flex items-center justify-between rounded-xl bg-[#f6f6f5] px-3 py-2"><XmasLogo h={24} cap={on} /><RiMenuLine className="size-5 text-text-secondary" aria-hidden /></div></div>
        </div>
      </section>

      <section>
        <Label>2 · Snow falling in the chat</Label>
        <div className="relative mx-auto flex h-[460px] w-[400px] max-w-full flex-col overflow-hidden rounded-2xl border border-separator-border bg-white">
          <header className="flex items-center gap-2 border-b border-separator-border px-4 py-3"><b className="text-body-medium text-text-primary">Assistant</b></header>
          <div className="flex flex-1 flex-col justify-end gap-3 p-4">
            <AgentMessage role="user" text="Who is free at 4pm today?" />
            <AgentMessage role="assistant" text="Anita Gurung and Sunita Tamang are free at 4:00 pm. Room 2 and Room 3 are free too." />
            <div className="rounded-[20px] bg-background-secondary-default px-4 py-3 text-body-regular text-text-tertiary">Ask anything…</div>
          </div>
          {on && <><Lights /><Glitter spots={[[12, 22, 0], [82, 30, 0.5], [30, 55, 1], [90, 68, 1.4], [8, 80, 0.8]]} /><Snow /></>}
        </div>
      </section>
      <section>
        <Label>3 · Dashboard / other pages: same snow and lights over the page header</Label>
        <div className="relative h-[220px] overflow-hidden rounded-2xl border border-separator-border bg-white">
          <div className="flex items-center gap-6 border-b border-separator-border px-5 py-4"><XmasLogo h={30} cap={on} /><b className="text-body-medium text-text-primary">Dashboard</b></div>
          <div className="grid grid-cols-3 gap-3 p-5">{["Today's bookings 18", "Sales NPR 52,400", "Free rooms 3 of 4"].map((x) => <div key={x} className="rounded-xl bg-background-secondary-default p-4 text-body-medium text-text-primary">{x}</div>)}</div>
          {on && <><Lights /><Glitter spots={[[20, 40, 0], [55, 70, 0.7], [88, 35, 1.2]]} /><Snow n={50} /></>}
        </div>
      </section>
      <p className="text-caption-1-regular text-text-tertiary">Real: the Zennly logo file and BoardUI AgentMessage. Drawn here: the cap (SVG), snow, gold glitter and blinking lights (CSS). Snow stops for people who turned on "reduce motion".</p>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
