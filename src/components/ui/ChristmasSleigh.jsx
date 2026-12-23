import React, { useEffect, useRef } from 'react';
import sleigh from 'assets/brand/santa-sleigh.webp';

// Christmas: a line of snow on the top edge of the content card, with a small Santa sleigh riding along it, left to right, on loop.
// Rendered by AppShell only when CHRISTMAS_ENABLED. pointer-events none; stays still for "reduce motion".
// Same snow look as the Zennly site (blobs + lighting filter), scaled down to a thin drift. Clump paths: viewBox 0 0 200 60.
const CLUMP_A = 'M6 50C2 30 14 8 54 6S150 4 194 20C176 32 146 26 128 30 118 34 118 46 110 46S104 34 94 32 76 36 72 44 58 48 56 40 40 38 36 48 26 60 20 58 8 58 6 50Z';
const CLUMP_B = 'M4 32C16 20 28 22 44 10S76 6 96 14 128 8 146 12 184 16 197 26C188 38 172 30 156 33S128 40 112 35 82 34 70 36C66 40 67 48 63 48S60 40 56 40 52 56 47 56 44 42 40 39 14 42 4 32Z';
const CLUMP_C = 'M4 34C24 28 40 10 66 16S104 0 124 10 158 28 196 34C180 46 160 38 146 42 140 58 128 58 124 44 100 36 84 48 60 42S16 46 4 34Z';
const CLUMP_D = 'M4 28C24 14 48 18 70 10S120 12 146 8 194 10 196 34C197 48 194 58 187 58S180 48 178 40 166 34 160 38 156 50 150 50 145 40 138 36 100 32 78 34 22 40 4 28Z';
const CLUMPS = [
  { style: { left: '10px', top: '-10px', width: 'max(90px,12%)', height: '34px' }, d: CLUMP_A },
  { style: { left: '21%', top: '-13px', width: '22%', height: '34px' }, d: CLUMP_B },
  { style: { left: '50%', top: '-9px', width: '9%', height: '24px' }, d: CLUMP_C },
  { style: { left: '64%', top: '-12px', width: '16%', height: '32px' }, d: CLUMP_B },
  { style: { right: '0px', top: '-11px', width: 'max(110px,15%)', height: '36px' }, d: CLUMP_D },
];

const ChristmasSleigh = () => {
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
      <img ref={img} src={sleigh} alt="" className="absolute -top-[31px] h-[34px] w-auto" style={{ left: '-90px' }} />
      {CLUMPS.map(({ style, d }) => (
        <svg key={d + style.left + style.right} viewBox="0 0 200 60" preserveAspectRatio="none" className="absolute block max-lg:origin-top max-lg:scale-y-50" style={{ ...style, filter: 'url(#xmas-snow-app)', overflow: 'visible' }}>
          <path fill="#fff" d={d} />
        </svg>
      ))}
    </div>
  );
};

export default ChristmasSleigh;
