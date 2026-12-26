// Phone photos are usually 3-12 MB. Shrink them in the browser before upload; small files are left exactly as they are.
// Every photo also gets a small copy for the grid tiles, so a gallery never downloads the full files.
const KEEP_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 2400;
const THUMB_SIDE = 480;
const QUALITY = 0.85;
const SHRINKABLE = ['image/jpeg', 'image/png', 'image/webp'];

// The small copy sits beside the photo: <uuid>.png -> <uuid>.thumb.jpg
export const thumbPathFor = (path) => path.replace(/\.[^./]+$/, '.thumb.jpg');

const toJpeg = (img, maxSide) => {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
};

// Returns { photo, thumb }. Decodes once; any failure falls back to the original file and no small copy.
export async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  let photo = file;
  let thumb = null;
  try {
    // An <img> (not createImageBitmap) applies the EXIF rotation, so iPhone portraits stay upright.
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    if (file.size > KEEP_BYTES && SHRINKABLE.includes(file.type)) {
      const blob = await toJpeg(img, MAX_SIDE);
      if (blob && blob.size < file.size) photo = new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' });
    }
    thumb = await toJpeg(img, THUMB_SIDE);
  } catch (err) {
    console.error('[preparePhoto]', err?.message || 'could not read the image');
  } finally {
    URL.revokeObjectURL(url);
  }
  return { photo, thumb };
}
