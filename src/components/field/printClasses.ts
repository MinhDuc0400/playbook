/** Print colours (FR-IO-09, D-56): a printed sheet is always light, so `dark:` variants are dropped. */
export function printClass(cls: string | undefined, print: boolean | undefined): string | undefined {
  if (!print || cls === undefined) return cls;
  return cls
    .split(/\s+/)
    .filter((c) => c !== '' && !c.startsWith('dark:'))
    .join(' ');
}
