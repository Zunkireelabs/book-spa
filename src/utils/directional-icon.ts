// shortcut: Zennly is left-to-right only, so nothing mirrors. Importing the six Remix arrows here put every Remix icon
// in the app into the first download (15 kB, ZNLY-566). If RTL arrives, mark mirrored icons without importing them here.
export function directionalIconClass(_icon: unknown): string | undefined {
  return undefined;
}
