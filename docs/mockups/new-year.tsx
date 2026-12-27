// PREVIEW ONLY (docs/mockups). New Year touches for approval, options A + B:
// B: on the normal white loading screen the logo gives one small burst and "2027" arrives beside it. The app never waits for it.
// A: in the app, "2027" stays by the logo, and the page's top line (where the Christmas snow and sleigh are) carries gold dust with a small rocket.
// Real: LoadingScreen, logo, Button, SegmentedControl, the inbox parts. Drawn here: "2027", dust, rocket, bursts, and a stand-in for the live app's menu + 48px bar.
// Sample data. Not imported by the app. ?t=3 freezes the line at that second, ?load=9 sets the loading time (for screenshots).
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { RiCalendarLine, RiDashboardLine, RiGroupLine, RiBarChartLine, RiSettings3Line, RiUserStarLine, RiScissors2Line, RiWalletLine, RiNotification3Line, RiMapPinLine } from "@remixicon/react";
import { AuthProvider } from "../../src/contexts/AuthContext";
import { LoadingScreen } from "../../src/components/ProtectedRoute";
import BrandMark from "../../src/components/ui/BrandMark";
import Button from "../../src/components/ui/Button";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { ConvoList, CONVOS, Thread } from "./inboxParts";

const params = new URLSearchParams(location.search);
const FREEZE = params.get("t");
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const GOLDS = ["#C8962E", "#E3B64F", "#A87416", "#F0CE7A"];
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/* "2027" in gold, drawn on the same 157-high grid as the logo file so both stand on one baseline at any size. */
const Year = ({ className }: { className: string }) => {
  const id = useId();   // own gradient per copy: one inside a hidden menu would paint nothing
  return (
  <svg viewBox="0 0 300 157" className={className} role="img" aria-label="2027" style={{ overflow: "visible" }}>
    <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#D9A93F" /><stop offset=".5" stopColor="#B27C1B" /><stop offset="1" stopColor="#D09C33" /></linearGradient></defs>
    <text x="24" y="127" fontFamily="'NY Bodoni', Georgia, serif" fontSize="132" fill={`url(#${id})`}>2027</text>
  </svg>
  );
};

type Spark = { a: number; v: number; c: string; life: number };
const sparks = (n: number): Spark[] => Array.from({ length: n }, (_, i) => ({ a: (i / n) * 6.283 + Math.random() * 0.2, v: i % 3 ? 0.8 + Math.random() * 0.2 : 0.4 + Math.random() * 0.25, c: i % 5 === 0 ? "#2D5A27" : GOLDS[i % 4], life: 0.55 + Math.random() * 0.3 }));
function burst(g: CanvasRenderingContext2D, list: Spark[], x: number, y: number, R: number, age: number) {
  if (age < 0) return;
  const at = (s: Spark, t: number) => { const d = R * s.v * (1 - Math.exp(-6 * t)); return [x + Math.cos(s.a) * d, y + Math.sin(s.a) * d + R * 0.35 * t * t] as const; };
  g.lineCap = "round";
  for (const s of list) { const k = age / s.life; if (k >= 1) continue; const p = at(s, Math.max(0, age - 0.08)), q = at(s, age); g.globalAlpha = 1 - k * k; g.strokeStyle = s.c; g.lineWidth = 1.5 * (1 - k * 0.6); g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke(); }
}
const fit = (cv: HTMLCanvasElement, w: number, h: number) => { const d = Math.min(window.devicePixelRatio, 2); cv.width = w * d; cv.height = h * d; const g = cv.getContext("2d")!; g.scale(d, d); return g; };

/* B: one small burst where "2027" appears, on the real loading screen. */
function Loading() {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [slot, setSlot] = useState<Element | null>(null);
  useEffect(() => { setSlot(box.current!.querySelector(".animate-pulse")); }, []);
  useEffect(() => {
    if (!slot || REDUCED) return undefined;
    const g = fit(cv.current!, 260, 260), list = sparks(44), t0 = performance.now(); let raf = 0;
    const tick = (now: number) => { const t = (now - t0) / 1000 - 0.28; g.globalAlpha = 1; g.clearRect(0, 0, 260, 260); burst(g, list, 130, 130, 92, t); if (t < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [slot]);
  return (
    <div ref={box} className="fixed inset-0 z-modal [&_.animate-pulse]:!flex [&_.animate-pulse]:!animate-none">
      <LoadingScreen />
      {slot && createPortal(<span className="ny-in relative inline-flex"><canvas ref={cv} aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 size-[260px] max-w-none -translate-x-1/2 -translate-y-1/2" /><Year className="relative h-12 w-auto shrink-0" /></span>, slot)}
    </div>
  );
}

/* A: gold dust along the page's top line, and a rocket that rides it, lifts off and pops. Same place and layer as the Christmas sleigh. */
const TALL = 64, LINE = 50, LOOP = 15;   // canvas height, where the page's top line is in it, seconds per ride
function GoldLine() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, pop = sparks(40); let raf = 0, g: CanvasRenderingContext2D, w = 0;
    let still: HTMLCanvasElement, stars: { x: number; y: number; s: number }[] = [];
    const size = () => {
      w = cv.clientWidth; g = fit(cv, w, TALL);
      still = document.createElement("canvas"); const d = fit(still, w, TALL);
      for (let i = 0; i < w * 1.5; i += 1) {   // grains lie thick on the line and thin out above it, in soft heaps
        const x = 12 + Math.random() * (w - 12), heap = 1.6 + 2.6 * (0.5 + 0.5 * Math.sin(x / 47)) * (0.5 + 0.5 * Math.sin(x / 131 + 1)), up = -Math.log(1 - Math.random() * 0.97) * heap * 0.62;
        d.globalAlpha = 0.45 + Math.random() * 0.55; d.fillStyle = GOLDS[i % 4]; d.beginPath(); d.arc(x, LINE - up, 0.45 + Math.random() * 0.65, 0, 6.3); d.fill();
      }
      stars = Array.from({ length: Math.round(w / 55) }, () => ({ x: 16 + Math.random() * (w - 24), y: LINE - 1 - Math.random() * 5, s: Math.random() * 6.28 }));
    };
    const draw = (t: number) => {
      g.globalAlpha = 1; g.clearRect(0, 0, w, TALL); g.drawImage(still, 0, 0, w, TALL);
      for (const p of stars) {   // small four-point glints
        const k = Math.max(0, Math.sin(t * 1.5 + p.s)) ** 10, r = 4.5 * k; if (r < 0.4) continue;
        g.globalAlpha = k; g.fillStyle = "#D9A02B"; g.beginPath(); for (let i = 0; i < 8; i += 1) { const a = (i * Math.PI) / 4, q = i % 2 ? r * 0.22 : r; g.lineTo(p.x + Math.cos(a) * q, p.y + Math.sin(a) * q); } g.fill();
      }
      if (REDUCED) return;
      const T = t % LOOP, RIDE = 7.5, UP = 0.7, stop = w * 0.62;
      const pos = (n: number) => { if (n <= RIDE) return [-30 + (stop + 30) * (n / RIDE), LINE - 7, 0] as const; const k = clamp((n - RIDE) / UP); return [stop + 46 * k, LINE - 7 - 18 * k * k, -0.75 * k] as const; };
      if (T < RIDE + UP) {
        for (let i = 1; i < 26; i += 1) { const [x, y] = pos(Math.max(0, T - i * 0.028)); const j = Math.sin(i * 12.9 + Math.floor(T * 24) * 3.1); g.globalAlpha = (1 - i / 26) * 0.85; g.fillStyle = GOLDS[i % 4]; g.beginPath(); g.arc(x - 13, y + j * i * 0.14, 1.25 * (1 - i / 34), 0, 6.3); g.fill(); }
        const [x, y, a] = pos(T); g.globalAlpha = 1; g.save(); g.translate(x, y); g.rotate(a);
        g.strokeStyle = "#8A5A1E"; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-17, 3.4); g.lineTo(4, 3.4); g.stroke();            // stick
        g.fillStyle = "#C62F2F"; g.beginPath(); g.roundRect(-9, -3.6, 17, 7.2, 1.4); g.fill();                                        // tube
        g.fillStyle = "#EBC15C"; g.fillRect(-6.5, -3.6, 2, 7.2); g.fillRect(3.5, -3.6, 2, 7.2);                                       // gold bands
        g.beginPath(); g.moveTo(7.5, -4.8); g.lineTo(15.5, 0); g.lineTo(7.5, 4.8); g.closePath(); g.fillStyle = "#C8962E"; g.fill();  // tip
        g.restore();
      } else burst(g, pop, stop + 46, LINE - 25, 22, T - RIDE - UP);
    };
    size(); const ro = new ResizeObserver(() => { size(); draw(Number(FREEZE) || 0); }); ro.observe(cv);
    if (FREEZE || REDUCED) { draw(Number(FREEZE) || 1); return () => ro.disconnect(); }
    const t0 = performance.now(); const tick = (now: number) => { draw((now - t0) / 1000); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);
  return <div aria-hidden="true" className="pointer-events-none relative z-header h-0 shrink-0"><canvas ref={ref} className="absolute left-0 w-full" style={{ height: TALL, top: -LINE }} /></div>;
}

const Brand = () => <span className="inline-flex"><BrandMark className="h-7 w-auto" /><Year className="h-7 w-auto" /></span>;
const NAV = [[RiDashboardLine, "Dashboard"], [RiCalendarLine, "Calendar"], [RiScissors2Line, "Bookings"], [RiGroupLine, "Customers"], [RiUserStarLine, "Staff"], [RiWalletLine, "Payments"], [RiBarChartLine, "Reports"], [RiSettings3Line, "Settings"]] as const;

/* Stand-in for the live app frame: 240px menu, 48px bar, page with a rounded top-left corner. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-dvh overflow-hidden bg-surface-sidebar">
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col lg:flex">
        <div className="flex h-14 items-center px-5"><Brand /></div>
        <nav className="flex flex-col gap-0.5 px-3">{NAV.map(([I, l]) => <span key={l} className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-body-medium ${l === "Customers" ? "bg-white text-text-primary shadow-xs" : "text-text-secondary"}`}><I className="size-[18px]" aria-hidden />{l}</span>)}</nav>
      </aside>
      <div className="flex h-dvh flex-col lg:ml-60">
        <header className="flex h-12 shrink-0 items-center justify-between px-4"><span className="lg:hidden"><Brand /></span><span className="hidden items-center gap-1.5 text-body-medium text-text-secondary lg:flex"><RiMapPinLine className="size-4" aria-hidden />Lazimpat</span><RiNotification3Line className="size-5 text-text-secondary" aria-hidden /></header>
        <GoldLine />
        <main className="relative z-0 min-h-0 flex-1 overflow-clip rounded-tl-2xl border-l border-t border-border bg-white">{children}</main>
      </div>
    </div>
  );
}

const LOADS: Record<string, number> = { fast: 0.6, normal: 1.5, slow: 4 };
function Preview() {
  const [run, setRun] = useState(0);
  const [load, setLoad] = useState("normal");
  const [loading, setLoading] = useState(!FREEZE);
  useEffect(() => { if (!loading) return undefined; const id = setTimeout(() => setLoading(false), (Number(params.get("load")) || LOADS[load]) * 1000); return () => clearTimeout(id); }, [loading, run]);
  if (loading) return <Loading key={run} />;
  return (
    <>
      <Shell><div className="flex h-full gap-2.5 p-2.5 pt-4"><section className="hidden w-[300px] shrink-0 overflow-y-auto md:block"><ConvoList on="1" onPick={() => {}} /></section><Thread c={CONVOS[0]} /></div></Shell>
      <div className="fixed inset-x-0 bottom-4 z-toast mx-auto flex w-fit max-w-[calc(100vw-24px)] flex-wrap items-center justify-center gap-3 rounded-2xl border border-border bg-white p-3 shadow-spa-modal">
        <SegmentedControl selectedKeys={[load]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setLoad(String(v)); }} aria-label="Loading time">
          <SegmentedControlItem id="fast">Fast load</SegmentedControlItem><SegmentedControlItem id="normal">Normal</SegmentedControlItem><SegmentedControlItem id="slow">Slow</SegmentedControlItem>
        </SegmentedControl>
        <Button onClick={() => { setRun((n) => n + 1); setLoading(true); }}>Play again</Button>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<AuthProvider><Preview /></AuthProvider>);
