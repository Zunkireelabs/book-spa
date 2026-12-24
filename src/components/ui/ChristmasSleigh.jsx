import React, { useEffect, useRef, useState } from 'react';
import sleigh from 'assets/brand/santa-sleigh.webp';

// Christmas: a line of snow on the top edge of the content card, with a small Santa sleigh riding along it, left to right, on loop.
// Rendered by AppShell only when CHRISTMAS_ENABLED. pointer-events none; stays still for "reduce motion".
// Same snow look as the Zennly site (blobs + lighting filter), scaled down to a thin drift. Clump paths: viewBox 0 0 200 60.
const CLUMP_A = 'M6 30C2 24 14 8 54 6S150 8 194 30C176 36 146 30 128 32 118 34 118 46 110 46S104 34 94 32 76 36 72 44 58 48 56 40 40 38 36 48 26 60 20 58 12 44 6 30Z';
const CLUMP_B = 'M4 30C16 20 28 22 44 10S76 6 96 14 128 8 146 12 184 16 197 30C188 38 172 30 156 33S128 40 112 35 82 34 70 36C66 40 67 48 63 48S60 40 56 40 52 56 47 56 44 42 40 39 14 42 4 30Z';
const CLUMP_C = 'M4 30C24 28 40 10 66 16S104 0 124 10 158 28 196 30C180 46 160 38 146 42 140 58 128 58 124 44 100 36 84 48 60 42S16 46 4 30Z';
const CLUMP_D = 'M4 30C24 14 48 18 70 10S120 12 146 8 194 10 196 34C197 48 194 58 187 58S180 48 178 40 166 34 160 38 156 50 150 50 145 40 138 36 100 32 78 34 22 40 4 30Z';
const CLUMPS = [
  { style: { left: '10px', top: '-16.5px', width: 'max(90px,12%)', height: '34px' }, d: CLUMP_A },
  { style: { left: '21%', top: '-16.5px', width: '22%', height: '34px' }, d: CLUMP_B },
  { style: { left: '50%', top: '-13.5px', width: '9%', height: '28px' }, d: CLUMP_C },
  { style: { left: '64%', top: '-15.5px', width: '16%', height: '32px' }, d: CLUMP_B },
  { style: { right: '0px', top: '-20.5px', width: 'max(110px,15%)', height: '42px' }, d: CLUMP_D },
];

// Phone: four overlapping low drifts so the snow runs unbroken along the top line (the desktop set leaves gaps and tall icicles at 390px).
const CLUMP_C_TO_EDGE = CLUMP_C.replace('196 30C', '200 30C'); // the blur eats the last pixels of a thin tip, so it is drawn out to the very edge
// The first drift starts where the card's rounded top-left corner meets the line (16px in); the last one runs to the right edge.
const PHONE_CLUMPS = [
  { left: '12px', width: '34%' },
  { left: '22%', width: '34%' },
  { left: '44%', width: '34%' },
  { right: '-1px', width: '36%' },
].map((pos, i) => ({ style: { ...pos, top: '-13.5px', height: '26px' }, d: [CLUMP_B, CLUMP_C, CLUMP_B, CLUMP_C_TO_EDGE][i] }));
const PHONE = '(max-width: 639px)';

const ChristmasSleigh = () => {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const img = useRef(null);
  useEffect(() => {
    const el = img.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    // Rides along the snow line, then near the right corner lifts off, shrinks and fades into the sky.
    const run = el.animate([
      { transform: 'translate(0, 0) rotate(0deg) scale(1)', opacity: 1, offset: 0 },
      { transform: 'translate(calc(100cqw - 60px), 0) rotate(0deg) scale(1)', opacity: 1, offset: 0.86 },
      { transform: 'translate(calc(100cqw + 70px), -80px) rotate(-16deg) scale(0.4)', opacity: 0, offset: 1 },
    ], { duration: 18000, iterations: Infinity });
    return () => run.cancel();
  }, []);
  return (
    <div aria-hidden="true" className="pointer-events-none relative z-header h-0 shrink-0 [container-type:inline-size]">
      <svg width="0" height="0" className="absolute" aria-hidden="true">
        <defs>
          <filter id="xmas-snow-app" x="-6%" y="-60%" width="112%" height="240%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceAlpha" stdDeviation="3" result="b" />
            <feTurbulence type="fractalNoise" baseFrequency=".5" numOctaves="2" seed="4" result="n" />
            <feComposite in="b" in2="n" operator="arithmetic" k2="1" k3=".07" result="h" />
            <feDiffuseLighting in="h" surfaceScale="5" diffuseConstant="1.2" lightingColor="#fff"><feDistantLight azimuth="258" elevation="57" /></feDiffuseLighting>
            <feColorMatrix values=".40 0 0 0 .60  0 .31 0 0 .69  0 0 .19 0 .81  0 0 0 1 0" />
            <feComposite in2="SourceAlpha" operator="in" result="s" />
            <feDropShadow in="s" dx="0" dy="0" stdDeviation="0.8" floodColor="#6c83a3" floodOpacity=".38" result="e" />
            <feDropShadow in="e" dx="0" dy="2" stdDeviation="3" floodColor="#3c5170" floodOpacity=".22" />
          </filter>
        </defs>
      </svg>
      <img ref={img} src={sleigh} alt="" className="absolute -top-[33.5px] h-[34px] w-auto" style={{ left: '-90px' }} />
      {(phone ? PHONE_CLUMPS : CLUMPS).map(({ style, d }) => (
        <svg key={d + style.left + style.right} viewBox="0 0 200 60" preserveAspectRatio="none" className="absolute block" style={{ ...style, filter: 'url(#xmas-snow-app)', overflow: 'visible' }}>
          <path fill="#fff" d={d} />
        </svg>
      ))}
    </div>
  );
};

export default ChristmasSleigh;
