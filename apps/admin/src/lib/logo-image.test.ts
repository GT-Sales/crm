import { describe, expect, it } from 'vitest';

import { LOGO_SOURCE_MAX_BYTES, fitInSquare, logoFromFile } from './logo-image';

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
