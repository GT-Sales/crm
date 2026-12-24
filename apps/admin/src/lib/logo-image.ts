import { SITE_LOGO_MAX_CHARS } from '@gt-sales/contracts';

/** The largest file Settings → Branding reads; the result is far smaller. */
export const LOGO_SOURCE_MAX_BYTES = 5 * 1024 * 1024;

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
/** What the file picker offers. */
export const LOGO_ACCEPT = ACCEPTED.join(',');

/** Where an image of `width` × `height` sits, scaled to fit and centred, in a `box` square. */
export function fitInSquare(
  width: number,
  height: number,
  box = 128,
): { width: number; height: number; x: number; y: number } {
  const scale = box / Math.max(width, height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  return { width: w, height: h, x: Math.round((box - w) / 2), y: Math.round((box - h) / 2) };
}

/** A pixel that is part of the mark: not see-through and not (near) white. */
function isInk(data: Uint8ClampedArray, i: number): boolean {
  const alpha = data[i + 3] ?? 0;
  if (alpha <= 16) return false;
  return !((data[i] ?? 0) >= 245 && (data[i + 1] ?? 0) >= 245 && (data[i + 2] ?? 0) >= 245);
}

/**
 * The box around a logo's mark in RGBA `data` of `width` × `height`: empty
 * (transparent or white) edges trimmed, so the mark fills its tile. The whole
 * image when nothing would be left.
 */
export function contentBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (isInk(data, (y * width + x) * 4)) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
  if (right < 0) return { x: 0, y: 0, width, height };
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** The largest side the image is read at to find its mark. */
const TRIM_SCAN_MAX = 1024;

/** The part of `image` holding the mark, in its own pixels. */
function markOf(image: HTMLImageElement, box: number) {
  const naturalW = image.naturalWidth || box;
  const naturalH = image.naturalHeight || box;
  const scale = Math.min(1, TRIM_SCAN_MAX / Math.max(naturalW, naturalH));
  const w = Math.max(1, Math.round(naturalW * scale));
  const h = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d');
  if (!context) return { x: 0, y: 0, width: naturalW, height: naturalH };
  context.drawImage(image, 0, 0, w, h);
  const bounds = contentBounds(context.getImageData(0, 0, w, h).data, w, h);
  return {
    x: bounds.x / scale,
    y: bounds.y / scale,
    width: bounds.width / scale,
    height: bounds.height / scale,
  };
}

export async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function draw(image: HTMLImageElement, box: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = box;
  canvas.height = box;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot read images. Try another browser.');
  // Empty edges are trimmed first, so the mark itself fills the square.
  const mark = markOf(image, box);
  const rect = fitInSquare(mark.width, mark.height, box);
  context.drawImage(
    image,
    mark.x,
    mark.y,
    mark.width,
    mark.height,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
  );
  return canvas.toDataURL('image/png');
}

/**
 * A logo file made into what the API keeps: a PNG data URL, the image with
 * its empty edges trimmed and scaled to fit (never cropped) in a 128 px transparent square, or 96 px if that is
 * still too long. SVG is drawn here and never stored as SVG. Throws a message
 * the page shows as it is.
 */
export async function logoFromFile(file: File): Promise<string> {
  if (!ACCEPTED.includes(file.type)) throw new Error('Choose a PNG, JPG, WebP or SVG image.');
  if (file.size > LOGO_SOURCE_MAX_BYTES)
    throw new Error('That image is over 5 MB. Choose a smaller one.');
  let image: HTMLImageElement;
  try {
    image = await loadImage(file);
  } catch {
    throw new Error('That image could not be read. Try another file.');
  }
  for (const box of [128, 96]) {
    const logo = draw(image, box);
    if (logo.length <= SITE_LOGO_MAX_CHARS) return logo;
  }
  throw new Error('That image is too detailed to use as a logo. Try a simpler one.');
}
