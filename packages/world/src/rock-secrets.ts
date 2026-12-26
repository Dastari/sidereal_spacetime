/**
 * What is in the rocks of a field (#1786). Their places, sizes and forms follow from the field, and
 * everybody may work those out. Their ore, its amounts and what is hidden in them follow from the lasting
 * secret of the server, and a client is told what its player can see: the first ore, where that comes up
 * to the skin, and what lies in cells that were cut. The rest is told to somebody whose scanner reaches
 * the rock, and what is hidden to somebody who is close.
 */
import type {
  FieldRockVein,
  ProceduralFieldRock,
} from "@sidereal/content/asteroid-fields";
import type { AsteroidField } from "@sidereal/content/system-map";
import { rockInside } from "@sidereal/sim/rock-carving";
import {
  findOf,
  keyOf,
  veinsOf,
  type RockKeys,
} from "@sidereal/sim/rock-contents";
import {
  oreInCuts,
  oreOnSkin,
  packOre,
  packSkin,
} from "@sidereal/sim/rock-sight";
import type { AsteroidRockStateRow, TouchedRockVein } from "./asteroid-fields";
import { lastingSecret } from "./lasting-secret";
import { isCarved, isPieceId, mineralsOf, type RockForm } from "./rock-pieces";

export type SecretDb = Partial<Parameters<typeof lastingSecret>[0]>;
type State = AsteroidRockStateRow | null | undefined;

const known = new Map<string, RockKeys>();
/** The keys of a rock, others each time that it comes back. A piece has those of the rock it was. */
function keysFor(
  { lastingSecretRow }: SecretDb,
  rockId: string,
  round: number,
): RockKeys | undefined {
  const secret = lastingSecretRow?.id.find(0)?.value;
  if (!secret || !lastingSecretRow) return;
  const [whole, piece] = rockId.split("~"),
    // `loosenParts` counts the rounds of a massive rock in the first number of its pieces.
    id = `${whole}#${piece ? Math.floor(parseInt(piece) / 100_000) : round}`,
    at = `${secret}|${id}`;
  let keys = known.get(at);
  if (!keys) {
    const key = (purpose: string) =>
      keyOf(lastingSecret({ lastingSecretRow }, purpose, id)!);
    keys = {
      ...{ skin: key("rock-skin"), ore: key("rock-ore") },
      find: key("rock-find"),
    };
    if (known.size >= 4096) known.clear();
    known.set(at, keys);
  }
  return keys;
}

/** The rock with what is in it. Of one that somebody has worked on, the ores are written down. Nothing as
 * long as the server has no secret. */
export function withContents(
  db: SecretDb,
  field: AsteroidField,
  rock: ProceduralFieldRock,
  state: State,
): ProceduralFieldRock {
  const keys = keysFor(db, rock.id, state?.respawnCount ?? 0),
    { veinsJson = "[]" } = state ?? {},
    find = keys && findOf(field, keys.find);
  return {
    ...rock,
    veins:
      veinsJson !== "[]"
        ? (JSON.parse(veinsJson) as TouchedRockVein[]).map(
            ({ index, materialId, remainingUnits, cutUnits }) =>
              ({
                ...{ index, materialId },
                totalUnits: remainingUnits + cutUnits,
              }) as FieldRockVein,
          )
        : keys
          ? veinsOf(field, rock.sizeBucket, keys)
          : [],
    ...(find ? { find } : { find: undefined }),
  };
}

/** How the ore lies in a rock that is carved, or in one that such a rock was before. */
export const oreIn = (
  db: SecretDb,
  { rock, state }: { rock: ProceduralFieldRock; state: State },
  frameRadius: number,
) =>
  rockInside(
    rock.seed,
    frameRadius,
    mineralsOf(rock),
    keysFor(db, rock.id, state?.respawnCount ?? 0),
  );

/** What the picture of a massive rock shows of its ore, and which of its ores somebody knows from looking
 * at it. */
export function oreSeen(
  db: SecretDb,
  of: { rock: ProceduralFieldRock; state: State },
  { frame, grid, left }: Pick<RockForm, "frame" | "grid" | "left">,
) {
  const { vein } = oreIn(db, of, frame.radius),
    cuts = oreInCuts(vein, grid.solid, left, grid.n),
    skin = oreOnSkin(vein, grid.n),
    seen = new Set(cuts);
  if (skin.includes(1)) seen.add(0);
  return {
    skin: packSkin(skin),
    ore: packOre(cuts),
    /** Its ores in their order, "" for one that nobody has seen yet. */
    minerals: mineralsOf(of.rock)
      .map((name, i) => (seen.has(i) ? name : ""))
      .join()
      .replace(/,+$/, ""),
    seen,
  };
}

/** The numbers of the ores whose amount this rock shows. Undefined: that of all. A rock that breaks shows
 * them with the first cut, one that is carved those that were cut free. */
export function amountsSeen(
  db: SecretDb,
  of: { rock: ProceduralFieldRock; state: State },
  form: () => RockForm,
): ReadonlySet<number> | undefined {
  const { rock, state } = of,
    { frame, grid, left } = form();
  if (!isCarved(rock, frame.radius))
    return isPieceId(rock.id) ||
      state?.veinsJson.match(/"cutUnits":[1-9]/) ||
      left.some((cell, k) => !cell && grid.solid[k])
      ? undefined
      : new Set();
  return new Set(
    oreInCuts(
      oreIn(db, of, frame.radius).vein,
      ...([grid.solid, left, grid.n] as const),
    ),
  );
}
