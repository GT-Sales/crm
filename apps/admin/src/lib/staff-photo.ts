import { STAFF_PHOTO_MAX_CHARS } from '@gt-sales/contracts';

import { loadImage } from './logo-image';

/** The largest file the photo picker reads: a phone camera's photo fits. */
export const PHOTO_SOURCE_MAX_BYTES = 15 * 1024 * 1024;
const PHOTO_SIDE = 160;

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];
export const PHOTO_ACCEPT = ACCEPTED.join(',');

/** The middle square of an image, nearer the top of a tall one, where the face is. */
export function centreSquare(
  width: number,
  height: number,
): { x: number; y: number; side: number } {
  const side = Math.min(width, height);
  return { side, x: Math.round((width - side) / 2), y: Math.round((height - side) / 3) };
}

/**
 * A photo file made into what the API keeps: a 160 px square JPEG data URL.
 * Drawing it again also drops the location a phone writes into its photos.
 * Throws a message the page shows as it is.
 */
export async function photoFromFile(file: File): Promise<string> {
  if (!ACCEPTED.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.');
  if (file.size > PHOTO_SOURCE_MAX_BYTES)
    throw new Error('That photo is over 15 MB. Choose a smaller one.');
  let image: HTMLImageElement;
  try {
    image = await loadImage(file);
  } catch {
    throw new Error('That photo could not be read. Try another one.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_SIDE;
  canvas.height = PHOTO_SIDE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot read photos. Try another browser.');
  // A see-through image would turn black as a JPEG.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, PHOTO_SIDE, PHOTO_SIDE);
  context.imageSmoothingQuality = 'high';
  const { x, y, side } = centreSquare(image.naturalWidth, image.naturalHeight);
  context.drawImage(image, x, y, side, side, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
  for (const quality of [0.88, 0.7, 0.5]) {
    const photo = canvas.toDataURL('image/jpeg', quality);
    if (photo.length <= STAFF_PHOTO_MAX_CHARS) return photo;
  }
  throw new Error('That photo could not be made small enough. Try another one.');
}
