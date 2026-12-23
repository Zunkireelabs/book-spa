import { describe, it, expect, vi, afterEach } from 'vitest';
import { shrinkPhoto } from './shrinkPhoto';

const MB = 1024 * 1024;
const file = (size, type = 'image/jpeg', name = 'IMG_1.HEIC.jpeg') => new File([new Uint8Array(size)], name, { type });

// jsdom/node have no real image decoding or canvas, so both are faked.
function fakeBrowser({ width = 4032, height = 3024, outBytes = MB, broken = false } = {}) {
  const canvas = {
    getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
    toBlob: (cb) => cb(new Blob([new Uint8Array(outBytes)], { type: 'image/jpeg' })),
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('Image', class {
    naturalWidth = width;
    naturalHeight = height;
    set src(_) { queueMicrotask(() => (broken ? this.onerror() : this.onload())); }
  });
  const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: revoke });
  return { canvas, revoke };
}

afterEach(() => vi.unstubAllGlobals());

describe('shrinkPhoto', () => {
  it('returns a file of 2 MB or less, and any GIF, untouched', async () => {
    const small = file(2 * MB);
    const gif = file(3 * MB, 'image/gif', 'a.gif');
    expect(await shrinkPhoto(small)).toBe(small);
    expect(await shrinkPhoto(gif)).toBe(gif);
  });

  it('shrinks a large photo to a JPEG with longest side 2400', async () => {
    const { canvas, revoke } = fakeBrowser();
    const out = await shrinkPhoto(file(6 * MB, 'image/png', 'scan.v2.png'));
    expect([canvas.width, canvas.height]).toEqual([2400, 1800]);
    expect([out.name, out.type, out.size]).toEqual(['scan.v2.jpg', 'image/jpeg', MB]);
    expect(revoke).toHaveBeenCalled();
  });

  it('never enlarges', async () => {
    const { canvas } = fakeBrowser({ width: 800, height: 600 });
    await shrinkPhoto(file(3 * MB));
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
  });

  it('keeps the original when decoding fails or the result is not smaller', async () => {
    const big = file(3 * MB);
    fakeBrowser({ broken: true });
    expect(await shrinkPhoto(big)).toBe(big);
    fakeBrowser({ outBytes: 4 * MB });
    expect(await shrinkPhoto(big)).toBe(big);
  });
});
