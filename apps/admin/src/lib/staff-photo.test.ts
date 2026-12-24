import { describe, expect, it } from 'vitest';

import { centreSquare, PHOTO_SOURCE_MAX_BYTES, photoFromFile } from './staff-photo';

describe('centreSquare', () => {
  it('takes the middle of a wide photo and the upper part of a tall one', () => {
    expect(centreSquare(400, 100)).toEqual({ side: 100, x: 150, y: 0 });
    expect(centreSquare(300, 600)).toEqual({ side: 300, x: 0, y: 100 });
  });
});

describe('photoFromFile', () => {
  it('refuses a file that is no photo, or too large, before reading it', async () => {
    await expect(
      photoFromFile(new File(['hello'], 'notes.txt', { type: 'text/plain' })),
    ).rejects.toThrow('Choose a JPG, PNG or WebP photo.');
    const huge = new File([new Uint8Array(PHOTO_SOURCE_MAX_BYTES + 1)], 'a.jpg', {
      type: 'image/jpeg',
    });
    await expect(photoFromFile(huge)).rejects.toThrow('That photo is over 15 MB.');
  });
});
