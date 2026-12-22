/** Sample records for the gallery and tests. Not game content. */
import type { HudIconKind } from "../../hud-icons";
import type { DataBadge, DataTone } from "./paint";

/** Small seeded generator, so captures and tests repeat exactly. */
export function sequence(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(n ^ (n >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return ((n ^ (n >>> 13)) >>> 0) / 2 ** 32;
  };
}

export interface CargoLot {
  readonly id: string;
  readonly name: string;
  readonly kind: "Ore" | "Fuel" | "Parts" | "Medical" | "Food" | "Ammunition";
  readonly units: number;
  readonly mass: number;
  readonly value: number;
  readonly condition: number;
  readonly bay: string;
  readonly owner: string;
  readonly status: "Stowed" | "Loading" | "Held" | "Damaged";
  readonly sealed: boolean;
}
const goods: Record<CargoLot["kind"], readonly string[]> = {
  Ore: ["Ferrite ore", "Cobalt ore", "Ice block", "Silicate dust"],
  Fuel: ["Deuterium cell", "Reactor rod", "Thruster gel"],
  Parts: ["Coolant pump", "Armour plate", "Relay board", "Bearing set"],
  Medical: ["Trauma kit", "Plasma pack", "Suture foam"],
  Food: ["Ration crate", "Water drum", "Seed tray"],
  Ammunition: ["20 mm belt", "Torpedo casing", "Flare pack"],
};
export const cargoKinds = Object.keys(goods) as CargoLot["kind"][];
export const cargoIcon: Record<CargoLot["kind"], HudIconKind> = {
  Ore: "cargo",
  Fuel: "flame",
  Parts: "gear",
  Medical: "medkit",
  Food: "oxygen",
  Ammunition: "guns",
};
export const cargoTone: Record<CargoLot["status"], DataTone> = {
  Stowed: "success",
  Loading: "primary",
  Held: "warning",
  Damaged: "danger",
};
export const crewNames = [
  "Dastari",
  "Nova",
  "Rook",
  "Ines Vale",
  "Tomas Oduya",
  "Kestrel Han",
  "Mirela Voss",
  "Bram Achterberg",
] as const;

export function cargoLots(count: number, seed = 7): CargoLot[] {
  const next = sequence(seed);
  const of = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  return Array.from({ length: count }, (_, i) => {
    const kind = of(cargoKinds);
    const units = 1 + Math.floor(next() * 480);
    const mass = Math.round(units * (0.4 + next() * 9) * 10) / 10;
    const roll = next();
    return {
      id: `L-${String(i + 1).padStart(5, "0")}`,
      name: of(goods[kind]),
      kind,
      units,
      mass,
      value: Math.round(units * (4 + next() * 220)),
      condition: Math.round((0.35 + next() * 0.65) * 100) / 100,
      bay: `${of(["A", "B", "C", "D"])}${1 + Math.floor(next() * 12)}`,
      owner: of(crewNames),
      status:
        roll < 0.7
          ? "Stowed"
          : roll < 0.84
            ? "Loading"
            : roll < 0.94
              ? "Held"
              : "Damaged",
      sealed: next() < 0.4,
    };
  });
}

export interface CrewMember {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly level: number;
  readonly health: number;
  readonly post: string;
  readonly badge: DataBadge;
}
export const crew: readonly CrewMember[] = [
  ["Dastari", "Pilot", 12, 1, "Bridge", "On duty", "success"],
  ["Nova", "Engineer", 8, 0.82, "Reactor room", "On duty", "success"],
  ["Rook", "Security", 6, 0.64, "Airlock 2", "On duty", "success"],
  ["Ines Vale", "Medic", 9, 0.97, "Medical bay", "Resting", "neutral"],
  ["Tomas Oduya", "Gunner", 5, 0.31, "Medical bay", "Injured", "danger"],
  ["Kestrel Han", "Navigator", 11, 0.9, "Bridge", "Resting", "neutral"],
  ["Mirela Voss", "Quartermaster", 7, 0.88, "Cargo hold", "On duty", "success"],
  ["Bram Achterberg", "Mechanic", 4, 0.73, "Hangar", "Training", "primary"],
].map(([name, role, level, health, post, label, tone]) => ({
  id: String(name).toLowerCase().replace(/\W+/g, "-"),
  name: name as string,
  role: role as string,
  level: level as number,
  health: health as number,
  post: post as string,
  badge: { label: label as string, tone: tone as DataTone },
}));

export const levelTone = (value: number): DataTone =>
  value < 0.35 ? "danger" : value < 0.65 ? "warning" : "success";
export const credits = (value: number) =>
  `${Math.round(value).toLocaleString("en-AU")} cr`;
