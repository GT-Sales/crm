import { afterEach, expect, it } from 'vitest';

import { slowConnection } from './slow-connection';

function report(value: unknown): void {
  Object.defineProperty(navigator, 'connection', { configurable: true, value });
}
afterEach(() => {
  Reflect.deleteProperty(navigator, 'connection');
});

it.each([
  [undefined, false],
  [{}, false],
  [{ effectiveType: '4g', saveData: false }, false],
  [{ effectiveType: '4g', saveData: true }, true],
  [{ effectiveType: '3g' }, true],
  [{ effectiveType: '2g' }, true],
  [{ effectiveType: 'slow-2g' }, true],
])('reads %o as slow: %s', (connection, slow) => {
  report(connection);
  expect(slowConnection()).toBe(slow);
});

it('counts a browser that says nothing as fast', () => {
  expect(slowConnection()).toBe(false);
});
