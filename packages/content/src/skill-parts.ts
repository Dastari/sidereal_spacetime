/**
 * What a skill needs on the ship, and where a player finds it, for the line on its card (#1465).
 * Shops and ship plans are read from their own lists: a part that comes on sale, or into a plan, is
 * named here by itself.
 */
import { prefabById } from "./prefabs";
import type { SkillPart } from "./progression";
import { SHIP_STARTS } from "./ship-starts";
import { shopOffers, STATION_SHOPS } from "./station-shops";

interface Part {
  /** In the words of the card, after "Needs". */
  readonly name: string;
  /** A ship has it with one component of each of these groups. */
  readonly kinds: readonly (readonly string[])[];
  readonly note?: string;
}
const PARTS: Readonly<Record<SkillPart, Part>> = {
  shield: {
    name: "a shield",
    kinds: [["shield-generator"], ["shield-emitter"]],
    note: "It takes a generator and an emitter.",
  },
  flak: { name: "flak guns", kinds: [["flak-cannon"]] },
  guns: {
    name: "ship guns",
    kinds: [
      [
        "autocannon",
        "laser-cannon",
        "railgun",
        "plasma-turret",
        "flak-cannon",
        "point-defense",
        "side-cannon",
      ],
    ],
  },
  "jump-drive": {
    name: "a jump drive",
    kinds: [["warp-drive"]],
    note: "It fits ships of size L and XL.",
  },
  "drone-bay": { name: "a drone bay", kinds: [["drone-bay"]] },
};
const kindOf = (component: string) => {
  const dot = component.indexOf(".");
  return dot < 0 ? component : component.slice(0, dot);
};
const has = ({ kinds }: Part, components: Iterable<string>) => {
  const fitted = new Set<string>();
  for (const component of components) fitted.add(kindOf(component));
  return kinds.every((group) => group.some((kind) => fitted.has(kind)));
};

const KIND_BITS = new Map<string, number>();
const COMPILED_PARTS: readonly {
  readonly id: SkillPart;
  readonly groups: readonly number[];
}[] = (Object.keys(PARTS) as SkillPart[]).map((id) => ({
  id,
  groups: PARTS[id].kinds.map((group) => {
    let mask = 0;
    for (const kind of group) {
      let bit = KIND_BITS.get(kind);
      if (bit === undefined) {
        if (KIND_BITS.size >= 31)
          throw new Error("PARTS exceeds 31 distinct component kinds");
        bit = 1 << KIND_BITS.size;
        KIND_BITS.set(kind, bit);
      }
      mask |= bit;
    }
    return mask;
  }),
}));

/** What of all this a ship with these components has. */
export function skillPartsOf(components: readonly string[]): SkillPart[] {
  let fitted = 0;
  for (let i = 0; i < components.length; i++) {
    const bit = KIND_BITS.get(kindOf(components[i]));
    if (bit !== undefined) fitted |= bit;
  }
  const out: SkillPart[] = [];
  for (let i = 0; i < COMPILED_PARTS.length; i++) {
    const part = COMPILED_PARTS[i];
    let ok = true;
    for (let j = 0; j < part.groups.length; j++) {
      if ((fitted & part.groups[j]) === 0) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(part.id);
  }
  return out;
}

/** Where a player gets one, or undefined while nobody can. */
function placeOf({ kinds }: Part): string | undefined {
  const shops = kinds.map((group) =>
    STATION_SHOPS.find((shop) =>
      shopOffers(shop).some(({ definitionId }) =>
        group.includes(kindOf(definitionId.replace(/^part\./, ""))),
      ),
    ),
  );
  if (shops.every((shop) => !!shop))
    return `For sale at ${[...new Set(shops.map((s) => s!.name))].join(", and at ")}.`;
  // The ships of raiders are not for players.
  const ships = SHIP_STARTS.filter((id) => !id.startsWith("rj."))
    .map((id) => prefabById(id))
    .filter(
      (doc) =>
        !!doc &&
        has(
          { name: "", kinds },
          doc.mounts.map((m) => m.component),
        ),
    )
    .map((doc) => doc!.name);
  if (!ships.length) return undefined;
  return ships.length === 1
    ? `The ${ships[0]} has one.`
    : `The ${ships.slice(0, -1).join(", ")} and ${ships.at(-1)} have one.`;
}
const lines = new Map<SkillPart, { name: string; help: string }>();
/** The name of the part, and how to get it. */
export function skillPart(id: SkillPart) {
  let line = lines.get(id);
  if (!line) {
    const part = PARTS[id];
    lines.set(
      id,
      (line = {
        name: part.name,
        help: [part.note, placeOf(part)].filter(Boolean).join(" "),
      }),
    );
  }
  return line;
}
