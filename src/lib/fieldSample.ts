/** First non-null/non-empty value for a column across preview rows.
 *  `false` / `0` are VALID values (only null/undefined/empty string count
 *  as "no sample"). Used by the field-format editor to preview a field
 *  with its real data instead of a static example. */
export function firstNonNullValue(
  rows: Record<string, unknown>[] | undefined,
  col: string | undefined,
): unknown {
  if (!rows || !col) return undefined
  for (const r of rows) {
    const v = r[col]
    if (v !== null && v !== undefined && String(v).trim() !== '') return v
  }
  return undefined
}
