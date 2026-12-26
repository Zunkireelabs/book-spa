// PREVIEW ONLY (docs/mockups). Marketplace chat: need → area → Zennly studios near it. Not imported by any app.
// Studios and pins are copied from zennly-marketplace src/lib/studio-branches.ts; the real build reads the listings.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { RiChat3Line, RiCloseLine, RiSendPlaneFill, RiMapPin2Fill, RiFocus3Line, RiSparklingFill, RiRestartLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { cx } from "@/utils/cx";

type Pos = { lat: number; lng: number };
// Only what is listed on Zennly can ever be suggested: this list is the whole universe.
const STUDIOS = [
  { name: "Lazimpat", address: "Panipokhari, Lazimpat", photo: "lazimpat", lat: 27.73043, lng: 85.32523 },
  { name: "Thamel", address: "Paryatan Marg, Thamel", photo: "thamel", lat: 27.71515, lng: 85.31107 },
  { name: "Sanepa", address: "Kantu Hiti Marg, Sanepa", photo: "treatment-room", lat: 27.68884, lng: 85.30628 },
  { name: "Bhaisepati", address: "Gokul Awas Rd, Bhaisepati", photo: "jacuzzi", lat: 27.65442, lng: 85.30423 },
];
// Rough centre of each neighbourhood, for distance only.
const AREAS: Record<string, Pos> = {
  lazimpat: { lat: 27.7216, lng: 85.3206 }, thamel: { lat: 27.7154, lng: 85.3123 }, baluwatar: { lat: 27.7280, lng: 85.3300 },
  maharajgunj: { lat: 27.7390, lng: 85.3340 }, baneshwor: { lat: 27.6915, lng: 85.3420 }, koteshwor: { lat: 27.6756, lng: 85.3459 },
  boudha: { lat: 27.7215, lng: 85.3620 }, kalanki: { lat: 27.6933, lng: 85.2810 }, sanepa: { lat: 27.6867, lng: 85.3050 },
  jhamsikhel: { lat: 27.6770, lng: 85.3090 }, jawalakhel: { lat: 27.6730, lng: 85.3130 }, patan: { lat: 27.6766, lng: 85.3240 },
  bhaisepati: { lat: 27.6540, lng: 85.3040 }, "new road": { lat: 27.7030, lng: 85.3100 },
};

const km = (a: Pos, b: Pos) => {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const nearest = (from: Pos) => STUDIOS.map((s) => ({ ...s, km: km(from, s) })).sort((a, b) => a.km - b.km).slice(0, 3);

// shortcut: keyword rules, English and a little romanised Nepali. Swap for an LLM if people's wording misses too often.
const needOf = (t: string) =>
  /leg|foot|feet|calf|knee|khutta/i.test(t) ? "a foot and leg massage (reflexology or Thai massage)"
    : /back|neck|shoulder|dhad|kandha/i.test(t) ? "a deep tissue or Thai massage for back and shoulders"
    : /head|stress|tired|sleep|thakai/i.test(t) ? "a relaxing head, neck and shoulder or aroma massage"
    : /massage|body|pain|ache|dukh|spa/i.test(t) ? "a full body massage"
    : null;
const areaOf = (t: string) => Object.keys(AREAS).find((a) => t.toLowerCase().includes(a));

console.assert(needOf("i got leg pain, body need some massage")?.includes("leg"), "leg pain");
console.assert(areaOf("I am near Jhamsikhel") === "jhamsikhel", "area");
console.assert(nearest(AREAS.jhamsikhel)[0].name === "Sanepa", "nearest");

type Msg = { mine?: boolean; text?: string; studios?: ReturnType<typeof nearest> };
const HELLO: Msg = { text: "Namaste! Tell me what's bothering you, and I'll find a studio on Zennly near you." };

function Chat({ close }: { close: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([HELLO]);
  const [need, setNeed] = useState<string | null>(null);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs]);
  const say = (...m: Msg[]) => setMsgs((all) => [...all, ...m]);
  const show = (from: Pos, label: string) => say({ text: `Closest to ${label}:`, studios: nearest(from) });

  const send = (value: string) => {
    const t = value.trim();
    if (!t) return;
    setText("");
    say({ mine: true, text: t });
    const n = needOf(t), a = areaOf(t);
    if (n) setNeed(n);
    if (n && !need) say({ text: `Sorry you're hurting. I'd suggest ${n}.` }, { text: "If there is swelling, redness, warmth or sudden sharp pain, see a doctor before any massage." });
    if (a && (n || need)) show(AREAS[a], a.replace(/\b\w/g, (c) => c.toUpperCase()));
    else if (n || need) say({ text: n ? "Where are you right now? Pick an area or share your location." : "I don't know that area yet. Try one below, or share your location." });
    else say({ text: "Tell me where it hurts or what you want, for example \"leg pain\" or \"back massage\"." });
  };
  const locate = () => navigator.geolocation.getCurrentPosition(
    (p) => show({ lat: p.coords.latitude, lng: p.coords.longitude }, "you"),
    () => say({ text: "I couldn't get your location. Type your area instead." }),
  );
  const chips = need ? ["Lazimpat", "Thamel", "Baneshwor", "Sanepa", "Jhamsikhel", "Bhaisepati"] : ["My legs hurt", "Back and neck pain", "I feel stressed"];

  return (
    <section role="dialog" aria-label="Zennly assistant" className="fixed bottom-24 right-6 z-10 flex h-[640px] max-h-[calc(100dvh-7rem)] w-[400px] flex-col overflow-hidden rounded-3xl border border-separator-border bg-background-primary-default shadow-2xl max-sm:inset-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:rounded-none">
      <header className="flex items-center gap-3 border-b border-separator-border px-4 py-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-white"><RiSparklingFill className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1"><b className="block text-headline-medium text-text-primary">Zennly assistant</b><span className="block text-caption-1-regular text-text-secondary">Finds studios near you</span></div>
        <Button iconOnly variant="ghost" size="small" leadingIcon={RiRestartLine} aria-label="Start again" onClick={() => { setMsgs([HELLO]); setNeed(null); }} />
        <Button iconOnly variant="ghost" size="small" leadingIcon={RiCloseLine} aria-label="Close chat" onClick={close} />
      </header>
      <div role="log" aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto bg-background-secondary-default p-4">
        {msgs.map((m, i) => (
          <div key={i} className="flex flex-col gap-2">
            <p className={cx("max-w-[85%] rounded-2xl px-3.5 py-2.5 text-body-regular", m.mine ? "ms-auto rounded-br-md bg-primary text-white" : "me-auto rounded-bl-md bg-background-primary-default text-text-primary")}>{m.text}</p>
            {m.studios?.map((s) => (
              <article key={s.name} className="flex gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-2.5">
                <img src={`/docs/mockups/chat-photos/${s.photo}.jpg`} alt="" className="size-20 shrink-0 rounded-xl object-cover" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <b className="truncate text-body-medium text-text-primary">Nuad Thai Spa · {s.name}</b>
                  <span className="flex items-center gap-1 text-caption-1-regular text-text-secondary"><RiMapPin2Fill className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{s.km.toFixed(1)} km · {s.address}</span></span>
                  <div className="mt-auto flex gap-1.5"><Button size="small" className="bg-primary text-white">Book</Button><Button size="small" variant="secondary">Message spa</Button></div>
                </div>
              </article>
            ))}
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="flex gap-1.5 overflow-x-auto px-3 pt-3">
        {need && <Button size="small" variant="secondary" leadingIcon={RiFocus3Line} onClick={locate} className="shrink-0 rounded-full">Use my location</Button>}
        {chips.map((c) => <Button key={c} size="small" variant="secondary" onClick={() => send(c)} className="shrink-0 rounded-full">{c}</Button>)}
      </div>
      <form className="flex items-center gap-2 p-3" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} placeholder={need ? "Type your area" : "My legs hurt…"} className="h-11 min-w-0 flex-1 rounded-full border border-border-button-default bg-background-primary-default px-4 text-body-regular text-text-primary outline-none focus:border-primary" />
        <Button type="submit" iconOnly leadingIcon={RiSendPlaneFill} aria-label="Send" className="rounded-full bg-primary text-white" disabled={!text.trim()} />
      </form>
    </section>
  );
}

function Page() {
  const [open, setOpen] = useState(true);
  return (
    <div className="min-h-dvh">
      <main className="mx-auto max-w-5xl p-6"><h1 className="text-title-2-medium text-text-primary">Zennly</h1><p className="text-body-regular text-text-secondary">Stand-in for the marketplace page.</p></main>
      {open && <Chat close={() => setOpen(false)} />}
      <button type="button" aria-label={open ? "Close chat" : "Ask Zennly"} onClick={() => setOpen(!open)} className={cx("fixed bottom-6 right-6 flex h-14 items-center gap-2 rounded-full bg-primary px-5 text-body-medium text-white shadow-lg", open && "max-sm:hidden")}>
        {open ? <RiCloseLine className="size-5" aria-hidden /> : <><RiChat3Line className="size-5" aria-hidden />Ask Zennly</>}
      </button>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
