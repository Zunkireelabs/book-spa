import { describe, it, expect, vi, afterEach } from 'vitest';
import { preparePhoto, thumbPathFor } from './shrinkPhoto';

const MB = 1024 * 1024;
const file = (size, type = 'image/jpeg', name = 'IMG_1.HEIC.jpeg') => new File([new Uint8Array(size)], name, { type });

// jsdom/node have no real image decoding or canvas, so both are faked.
function fakeBrowser({ width = 4032, height = 3024, outBytes = MB, broken = false } = {}) {
  const sizes = [];
  const createElement = () => ({
    getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
    toBlob(cb) {
      sizes.push([this.width, this.height]);
      cb(new Blob([new Uint8Array(outBytes)], { type: 'image/jpeg' }));
    },
  });
  vi.stubGlobal('document', { createElement });
  vi.stubGlobal('Image', class {
    naturalWidth = width;
    naturalHeight = height;
    set src(_) { queueMicrotask(() => (broken ? this.onerror() : this.onload())); }
  });
  const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: revoke });
  return { sizes, revoke };
}

afterEach(() => vi.unstubAllGlobals());

describe('preparePhoto', () => {
  it('keeps a file of 2 MB or less, and any GIF, untouched, and still makes a small copy', async () => {
    fakeBrowser({ outBytes: 1000 });
    for (const f of [file(2 * MB), file(3 * MB, 'image/gif', 'a.gif')]) {
      const { photo, thumb } = await preparePhoto(f);
      expect(photo).toBe(f);
      expect(thumb.size).toBe(1000);
    }
  });

  it('shrinks a large photo to 2400 and the small copy to 480 on the longest side', async () => {
    const { sizes, revoke } = fakeBrowser();
    const { photo } = await preparePhoto(file(6 * MB, 'image/png', 'scan.v2.png'));
    expect(sizes).toEqual([[2400, 1800], [480, 360]]);
    expect([photo.name, photo.type, photo.size]).toEqual(['scan.v2.jpg', 'image/jpeg', MB]);
    expect(revoke).toHaveBeenCalled();
  });

  it('never enlarges', async () => {
    const { sizes } = fakeBrowser({ width: 400, height: 300 });
    await preparePhoto(file(3 * MB));
    expect(sizes).toEqual([[400, 300], [400, 300]]);
  });

  it('keeps the original when decoding fails (no small copy) or the result is not smaller', async () => {
    const big = file(3 * MB);
    fakeBrowser({ broken: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await preparePhoto(big)).toEqual({ photo: big, thumb: null });
    fakeBrowser({ outBytes: 4 * MB });
    expect((await preparePhoto(big)).photo).toBe(big);
  });
});

describe('thumbPathFor', () => {
  it('names the small copy beside the photo', () => {
    expect(thumbPathFor('o/b/customers/c/photos/abc.png')).toBe('o/b/customers/c/photos/abc.thumb.jpg');
    expect(thumbPathFor('o.x/photos/abc.jpg')).toBe('o.x/photos/abc.thumb.jpg');
  });
});
