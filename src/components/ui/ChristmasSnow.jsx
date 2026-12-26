import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

// Christmas: live 3D snow (three.js) over the whole app. Small six-armed crystals at different depths (near = bigger and faster), thick at the top of the
// screen, lighter in the middle, gone by the bottom. pointer-events none, stops when the tab is hidden, never starts for "reduce motion".
// Loaded lazily by ChristmasSnowLayer, only when CHRISTMAS_ENABLED and on computer screens (src/lib/featureFlags.js), so three.js is not in the normal bundle.
const N = 110;
const H = 16, D = 18;   // the box the flakes live in (world units); the width follows the screen

const ChristmasSnow = () => {
  const box = useRef(null);
  useEffect(() => {
    const el = box.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, failIfMajorPerformanceCaveat: true }); } catch { return undefined; } // no WebGL: no snow, nothing else changes
    // Software-only drawing (no graphics card) costs several CPU cores: no snow there either.
    const gl = renderer.getContext(); const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (info && /swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) { renderer.dispose(); return undefined; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    Object.assign(renderer.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    camera.position.z = 12;
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const g = c.getContext('2d'); g.translate(32, 32); g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineWidth = 3.2;
    for (let k = 0; k < 6; k += 1) {
      g.save(); g.rotate((k * Math.PI) / 3);
      g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -28);
      g.moveTo(0, -16); g.lineTo(-7, -23); g.moveTo(0, -16); g.lineTo(7, -23);
      g.moveTo(0, -8); g.lineTo(-4.5, -13); g.moveTo(0, -8); g.lineTo(4.5, -13);
      g.stroke(); g.restore();
    }
    let W = 30;
    const pos = new Float32Array(N * 3); const spd = new Float32Array(N); const ph = new Float32Array(N);
    for (let i = 0; i < N; i += 1) { pos[i * 3] = (Math.random() - 0.5) * W; pos[i * 3 + 1] = (Math.random() - 0.5) * H; pos[i * 3 + 2] = (Math.random() - 0.5) * D; spd[i] = 0.35 + Math.random() * 0.6; ph[i] = Math.random() * 6.28; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uMap: { value: tex }, uScale: { value: 300 }, uT: { value: 0 } },
      vertexShader: `uniform float uScale; attribute float aPh; varying float vFade; varying float vPh;
        void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=(.12+.2*fract(aPh*3.7))*uScale/-mv.z; gl_Position=projectionMatrix*mv; vPh=aPh;
          float y=gl_Position.y/gl_Position.w; vFade=smoothstep(-0.85,0.9,y); }`,
      fragmentShader: `uniform sampler2D uMap; uniform float uT; varying float vFade; varying float vPh;
        void main(){ vec4 t=texture2D(uMap,gl_PointCoord);
          float tw=.45+.55*pow(.5+.5*sin(uT*2.6+vPh*4.),3.);   // glitter: each flake flashes on its own beat
          vec3 c=vec3(.5,.58,.72);   // all silver; deep enough to show on the white page
          gl_FragColor=vec4(mix(c,vec3(1.),tw*.12),t.a*vFade*(.35+.65*tw)); }`,
    });
    const pts = new THREE.Points(geo, mat); scene.add(pts);
    const fit = () => {
      const w = el.clientWidth || 1; const h = el.clientHeight || 1;
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
      mat.uniforms.uScale.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y * 0.5;
      W = 12.5 * (w / h) + 6;
    };
    fit(); const ro = new ResizeObserver(fit); ro.observe(el);
    let raf = 0; let last = performance.now();
    const tick = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05); last = now;
      for (let i = 0; i < N; i += 1) {
        const k = 1 + (pos[i * 3 + 2] + D / 2) / D;   // nearer to the camera = faster
        pos[i * 3 + 1] -= spd[i] * k * dt * 1.4;
        pos[i * 3] += Math.sin(now / 1100 + ph[i]) * dt * 0.5 + dt * 0.25;
        if (pos[i * 3 + 1] < -H / 2) { pos[i * 3 + 1] = H / 2; pos[i * 3] = (Math.random() - 0.5) * W; }
        if (pos[i * 3] > W / 2) pos[i * 3] = -W / 2;
      }
      geo.attributes.position.needsUpdate = true;
      mat.uniforms.uT.value = now / 1000;
      pts.rotation.y = Math.sin(now / 6000) * 0.12;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(tick); } };
    document.addEventListener('visibilitychange', onVis); raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis); ro.disconnect(); geo.dispose(); tex.dispose(); mat.dispose(); renderer.dispose(); renderer.domElement.remove(); };
  }, []);
  // z-dropdown: above the header and sidebar, below dialogs and toasts.
  return <div ref={box} className="pointer-events-none fixed inset-0 z-dropdown overflow-hidden" aria-hidden="true" data-christmas-snow />;
};

export default ChristmasSnow;
