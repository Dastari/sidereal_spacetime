import type { AcceptedVault } from "@sidereal/render/crew/vault-run";

/** Row of `visible_crew_stance`: who is crouched, and the latest way over an obstacle. */
export interface CrewStanceRow {
  characterId: string;
  crouched: boolean;
  vaultMicros: bigint;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  nearM: number;
  farM: number;
  heightM: number;
  highNearM: number;
  highFarM: number;
  quick: boolean;
}
export interface Stance {
  crouched: boolean;
  vault?: AcceptedVault;
}
const known = new WeakMap<CrewStanceRow, Stance>();

/** The stance rows by character, in the form the renderer takes. */
export function stancesOf(rows: Iterable<CrewStanceRow>) {
  const out = new Map<string, Stance>();
  for (const row of rows) {
    let stance = known.get(row);
    if (!stance)
      known.set(
        row,
        (stance = {
          crouched: row.crouched,
          vault: row.vaultMicros
            ? { at: row.vaultMicros, over: row }
            : undefined,
        }),
      );
    out.set(row.characterId, stance);
  }
  return out;
}
