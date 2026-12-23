// PREVIEW ONLY (docs/mockups). Christmas touches for approval: (1) a small Santa cap on the real Zennly logo wherever it shows, (2) light snow falling over the chat.
// The logo and the chat messages are the real asset / installed BoardUI AgentMessage. The cap and the snow are DRAWN here (SVG + CSS), there is no installed part for them.
// Sample data. Not imported by any app.
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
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

/* Live 3D snow (three.js): flakes at different depths, so near ones are big and fast and far ones small and slow, drifting and turning with the wind.
   Transparent canvas over the box, pointer-events none, stops when the tab is hidden, never starts for "reduce motion". */
function Snow({ n = 70 }: { n?: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    Object.assign(renderer.domElement.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    camera.position.z = 12;
    const W = 22, H = 16, D = 18;   // the box the flakes live in (world units)
    const pos = new Float32Array(n * 3), spd = new Float32Array(n), ph = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * W; pos[i * 3 + 1] = (Math.random() - 0.5) * H; pos[i * 3 + 2] = (Math.random() - 0.5) * D; spd[i] = 0.35 + Math.random() * 0.6; ph[i] = Math.random() * 6.28; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aPh", new THREE.BufferAttribute(ph, 1));
    // Glitter, drawn in the shader (no image): a soft white bead with a silver-sage shadow so it reads on white, and a bright 4-point star
    // flash that fires at a different moment for every flake. Opacity fades with height (thick at the top, gone at the bottom).
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 300 } },
      vertexShader: `attribute float aPh; uniform float uScale; uniform float uTime; varying float vFade; varying float vGlint;
        void main(){ vec4 mv=modelViewMatrix*vec4(position,1.);
          float tw=pow(max(0.,sin(uTime*2.6+aPh*3.)),14.); vGlint=tw;
          gl_PointSize=(0.5+1.0*tw)*uScale/-mv.z; gl_Position=projectionMatrix*mv;
          float y=gl_Position.y/gl_Position.w; vFade=smoothstep(-0.85,0.9,y); }`,
      fragmentShader: `varying float vFade; varying float vGlint;
        float arm(vec2 p){ return smoothstep(.045,0.,abs(p.x))*smoothstep(.5,0.,abs(p.y)); }
        void main(){ vec2 p=gl_PointCoord-.5; float r=length(p)*2.;
          float bead=smoothstep(.5,.12,r)*(1.-vGlint*.4);
          float halo=smoothstep(1.,.25,r)*.4;
          vec2 q=vec2(p.x+p.y,p.x-p.y)*.7071;
          float star=(arm(p)+arm(p.yx)+.55*(arm(q)+arm(q.yx)))*vGlint;
          float white=clamp(bead+star,0.,1.);
          vec3 col=mix(vec3(.50,.60,.54),vec3(1.),white);
          gl_FragColor=vec4(col,max(max(halo,bead),star)*vFade); }`,
    });
    const pts = new THREE.Points(geo, mat); scene.add(pts);
    const fit = () => { const w = el.clientWidth || 1, h = el.clientHeight || 1; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); mat.uniforms.uScale.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y * 0.5; };
    fit(); const ro = new ResizeObserver(fit); ro.observe(el);
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05); last = now;
      for (let i = 0; i < n; i++) {
        const k = 1 + (pos[i * 3 + 2] + D / 2) / D;   // nearer to the camera = faster
        pos[i * 3 + 1] -= spd[i] * k * dt * 1.4;
        pos[i * 3] += Math.sin(now / 1100 + ph[i]) * dt * 0.5 + dt * 0.25;
        if (pos[i * 3 + 1] < -H / 2) { pos[i * 3 + 1] = H / 2; pos[i * 3] = (Math.random() - 0.5) * W; }
        if (pos[i * 3] > W / 2) pos[i * 3] = -W / 2;
      }
      geo.attributes.position.needsUpdate = true; mat.uniforms.uTime.value = now / 1000;
      pts.rotation.y = Math.sin(now / 6000) * 0.12;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(tick); } };
    document.addEventListener("visibilitychange", onVis); raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", onVis); ro.disconnect(); geo.dispose(); mat.dispose(); renderer.dispose(); renderer.domElement.remove(); };
  }, [n]);
  return <div ref={box} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden />;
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
        <Label>2 · Live 3D snow in the chat</Label>
        <div className="relative mx-auto flex h-[460px] w-[400px] max-w-full flex-col overflow-hidden rounded-2xl border border-separator-border bg-gradient-to-b from-[#e9f1ea] via-white to-white">
          <header className="flex items-center gap-2 border-b border-separator-border px-4 py-3"><b className="text-body-medium text-text-primary">Assistant</b></header>
          <div className="flex flex-1 flex-col justify-end gap-3 p-4">
            <AgentMessage role="user" text="Who is free at 4pm today?" />
            <AgentMessage role="assistant" text="Anita Gurung and Sunita Tamang are free at 4:00 pm. Room 2 and Room 3 are free too." />
            <div className="rounded-[20px] bg-background-secondary-default px-4 py-3 text-body-regular text-text-tertiary">Ask anything…</div>
          </div>
          {on && <Snow />}
        </div>
      </section>
      <section>
        <Label>3 · Dashboard / other pages: same snow over the page</Label>
        <div className="relative h-[220px] overflow-hidden rounded-2xl border border-separator-border bg-white">
          <div className="flex items-center gap-6 border-b border-separator-border px-5 py-4"><XmasLogo h={30} cap={on} /><b className="text-body-medium text-text-primary">Dashboard</b></div>
          <div className="grid grid-cols-3 gap-3 p-5">{["Today's bookings 18", "Sales NPR 52,400", "Free rooms 3 of 4"].map((x) => <div key={x} className="rounded-xl bg-background-secondary-default p-4 text-body-medium text-text-primary">{x}</div>)}</div>
          {on && <Snow />}
        </div>
      </section>
      <p className="text-caption-1-regular text-text-tertiary">Real: the Zennly logo file and BoardUI AgentMessage. Drawn here: the cap (SVG). The snow is live 3D (three.js). Snow does not start for people who turned on "reduce motion".</p>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
