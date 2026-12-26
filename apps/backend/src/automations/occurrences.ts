/** A date trigger's occurrence: once per detail and value, so a moved date counts anew. */
export const dateOccurrence = (key: string, value: string): string => `date:${key}:${value}`;

/** The key and the value a {@link dateOccurrence} names. */
export function occurrenceDate(occurrence: string): { key: string; value: string } | undefined {
  const [, key, ...value] = occurrence.split(':');
  return key && value.length > 0 ? { key, value: value.join(':') } : undefined;
}
