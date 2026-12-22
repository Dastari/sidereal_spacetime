/**
 * The two medkits beside the `medkit` plate (owner decision 2026-12-23, #497). Per second of use and
 * wait together all three restore the same health; they differ in how much, how long and how big.
 * One wait covers all kinds: the server stores the wait of the medkit that was used last.
 */
export interface MedkitKind {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly width: number;
  readonly height: number;
  readonly massKg: number;
  readonly healAmount: number;
  readonly useMs: number;
  readonly waitMs: number;
}
export const MEDKIT_KINDS: readonly MedkitKind[] = [
  {
    id: "medkit-ampoule",
    name: "Medical ampoule",
    role: "Small, quick medkit",
    width: 1,
    height: 2,
    massKg: 0.3,
    healAmount: 25,
    useMs: 1_000,
    waitMs: 10_000,
  },
  {
    id: "medkit-cuff",
    name: "Medical cuff",
    role: "Large, slow medkit",
    width: 3,
    height: 2,
    massKg: 1.4,
    healAmount: 75,
    useMs: 3_000,
    waitMs: 30_000,
  },
];
const MEDKIT_IDS: ReadonlySet<string> = new Set([
  "medkit",
  ...MEDKIT_KINDS.map((m) => m.id),
]);
export const isMedkitId = (definitionId: string) =>
  MEDKIT_IDS.has(definitionId);
