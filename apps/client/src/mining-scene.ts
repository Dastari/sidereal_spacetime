/** What the picture shows of mining (`packages/render/src/mining`), from the rows of the server. */
import type { MiningSceneState, SalvagePileSceneState } from "@sidereal/render";
import { miningBeamsForScene, type RockVeinRow } from "./mining";

export function miningForScene({
  veins,
  shapes = [],
  ...input
}: Parameters<typeof miningBeamsForScene>[0] & {
  veins: readonly Pick<
    RockVeinRow,
    "rockId" | "remainingUnits" | "totalUnits"
  >[];
  shapes?: readonly ({ rockId: string } & NonNullable<
    MiningSceneState["rocks"][number]["form"]
  >)[];
}): MiningSceneState {
  const forms = new Map(shapes.map((shape) => [shape.rockId, shape]));
  const rows = new Map(
    input.beams.map((beam) => [`mining-beam:${beam.mountKey}`, beam]),
  );
  return {
    beams: miningBeamsForScene(input).flatMap(
      ({ sourceCharacterId: id, fromWorld, toWorld }) => {
        const row = rows.get(id);
        return row && fromWorld && toWorld
          ? [
              {
                id,
                shipId: row.shipId,
                mountId: row.mountId,
                rockId: row.rockId,
                rock: toWorld,
                from: fromWorld,
              },
            ]
          : [];
      },
    ),
    rocks: veins.map(({ rockId, remainingUnits, totalUnits }) => ({
      id: rockId,
      left: remainingUnits,
      total: totalUnits,
      form: forms.get(rockId),
    })),
  };
}

/** Ore and crates out of a rock look different from what a lost ship leaves. The server counts a
 * crate's `revision` up from 1 with everything that is taken out of it. */
export const minedFind = ({
  kind,
  revision,
  oreRock,
}: {
  kind: string;
  oreRock?: string;
  revision?: number | bigint;
}): Pick<SalvagePileSceneState, "find" | "open" | "oreRock"> =>
  kind === "ore_chunk"
    ? { find: "ore", ...(oreRock && { oreRock }) }
    : kind === "loot_crate"
      ? { find: "crate", open: Number(revision ?? 1) > 1 }
      : {};
