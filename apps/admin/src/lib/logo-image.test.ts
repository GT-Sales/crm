import { describe, expect, it } from 'vitest';

import { LOGO_SOURCE_MAX_BYTES, contentBounds, fitInSquare, logoFromFile } from './logo-image';

/** An RGBA image of `w` × `h`, `fill` everywhere and `ink` inside the given box. */
function pixels(
  w: number,
  h: number,
  fill: [number, number, number, number],
  ink?: { x: number; y: number; w: number; h: number },
) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const inside = ink && x >= ink.x && x < ink.x + ink.w && y >= ink.y && y < ink.y + ink.h;
      data.set(inside ? [200, 20, 40, 255] : fill, (y * w + x) * 4);
    }
  return data;
}

describe('contentBounds', () => {
  it('trims a transparent margin around the mark', () => {
    const data = pixels(20, 20, [0, 0, 0, 0], { x: 3, y: 4, w: 10, h: 12 });
    expect(contentBounds(data, 20, 20)).toEqual({ x: 3, y: 4, width: 10, height: 12 });
  });

  it('trims a white margin too', () => {
    const data = pixels(20, 20, [255, 255, 255, 255], { x: 2, y: 2, w: 16, h: 16 });
    expect(contentBounds(data, 20, 20)).toEqual({ x: 2, y: 2, width: 16, height: 16 });
  });

  it('keeps the whole image when nothing would be left', () => {
    const data = pixels(8, 6, [255, 255, 255, 255]);
    expect(contentBounds(data, 8, 6)).toEqual({ x: 0, y: 0, width: 8, height: 6 });
  });
});

describe('fitInSquare', () => {
  it('fits a wide wordmark inside the square without cropping it', () => {
    expect(fitInSquare(400, 100)).toEqual({ width: 128, height: 32, x: 0, y: 48 });
  });

  it('fits a tall mark and centres it', () => {
    expect(fitInSquare(50, 200, 96)).toEqual({ width: 24, height: 96, x: 36, y: 0 });
  });

  it('scales a small square up to the box', () => {
    expect(fitInSquare(32, 32)).toEqual({ width: 128, height: 128, x: 0, y: 0 });
  });
});

describe('logoFromFile', () => {
  it('refuses a file that is not an image', async () => {
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await expect(logoFromFile(file)).rejects.toThrow('Choose a PNG, JPG, WebP or SVG image.');
  });

  it('refuses an image over 5 MB before reading it', async () => {
    const file = new File([new Uint8Array(LOGO_SOURCE_MAX_BYTES + 1)], 'huge.png', {
      type: 'image/png',
    });
    await expect(logoFromFile(file)).rejects.toThrow(
      'That image is over 5 MB. Choose a smaller one.',
    );
  });
});
