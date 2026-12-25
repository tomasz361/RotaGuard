import { BANDS, KINDS, type Band, type ShiftKind } from "./types.ts";

export type BandCounts = Record<Band, number>;
/** Care minutes per resident, per shift. */
export type RateTable = Record<Band, Record<ShiftKind, { direct: number; indirect: number }>>;

/**
 * Starting values only. Neither CQC nor the Care Inspectorate publishes a staffing ratio, so each home
 * must replace these with figures from its own dependency assessment.
 */
export const STARTER_RATES: RateTable = {
  low: { early: { direct: 35, indirect: 8 }, late: { direct: 35, indirect: 8 }, night: { direct: 20, indirect: 4 } },
  medium: { early: { direct: 60, indirect: 12 }, late: { direct: 55, indirect: 12 }, night: { direct: 35, indirect: 6 } },
  high: { early: { direct: 90, indirect: 18 }, late: { direct: 80, indirect: 18 }, night: { direct: 55, indirect: 9 } },
  one_to_one: { early: { direct: 420, indirect: 20 }, late: { direct: 420, indirect: 20 }, night: { direct: 570, indirect: 10 } },
};

export function careMinutes(counts: BandCounts, rates: RateTable): Record<ShiftKind, { direct: number; indirect: number }> {
  const out = {} as Record<ShiftKind, { direct: number; indirect: number }>;
  for (const k of KINDS) {
    out[k] = { direct: 0, indirect: 0 };
    for (const b of BANDS) {
      out[k].direct += counts[b] * rates[b][k].direct;
      out[k].indirect += counts[b] * rates[b][k].indirect;
    }
  }
  return out;
}
export const headcount = (minutes: number, shiftMinutes: number) => Math.ceil(minutes / Math.max(1, shiftMinutes));
