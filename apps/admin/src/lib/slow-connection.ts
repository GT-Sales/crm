/**
 * Whether the browser reports a slow connection or a wish to save data. There,
 * a read ahead of a click competes with the reads the person asked for. A
 * browser that says nothing (Safari, Firefox) counts as fast.
 */
export function slowConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const connection: unknown = Reflect.get(navigator, 'connection');
  if (typeof connection !== 'object' || connection === null) return false;
  if ('saveData' in connection && connection.saveData === true) return true;
  return (
    'effectiveType' in connection &&
    (connection.effectiveType === 'slow-2g' ||
      connection.effectiveType === '2g' ||
      connection.effectiveType === '3g')
  );
}
