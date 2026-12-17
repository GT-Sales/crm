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

async function loadImage(file: File): Promise<HTMLImageElement> {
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
  // An SVG without its own size reports 0: it fills the square.
  const rect = fitInSquare(image.naturalWidth || box, image.naturalHeight || box, box);
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height);
  return canvas.toDataURL('image/png');
}

/**
 * A logo file made into what the API keeps: a PNG data URL, the image scaled
 * to fit (never cropped) in a 128 px transparent square, or 96 px if that is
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
