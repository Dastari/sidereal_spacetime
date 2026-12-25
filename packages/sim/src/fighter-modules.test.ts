import { expect, it } from "vitest";
import {
  SNUB_FIGHTERS,
  VIREO_PLAN,
} from "@sidereal/content/prefabs/snub-fighters";
import { addBill } from "@sidereal/content/ship-materials";
import { prefabById } from "@sidereal/content/prefabs";
import {
  validateShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  FIGHTER_MODULES,
  FIGHTER_SLOTS,
  fighterModules,
  type FighterSlot,
} from "./fighter-modules";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  buildQueueSteps,
  BUILD_DRONE_SPECS,
  buildOrderMaterials,
} from "./ship-build-queue";
import { newBuildProblem } from "./ship-build-check";
import {
  applyExteriorSwaps,
  exteriorSwapsOf,
  prefabExteriorAssetIdForDocument,
} from "./ship-exterior";
import { orderCommands, shipOrder } from "./ship-order";
import {
  editVessel,
  PLAYER_PROFILE,
  vesselPieces,
  type VesselCommand,
} from "./vessel-edit";
import { designLines, editDesignLines } from "./vessel-lines";

const catalog = defaultPrefabComponentCatalog(),
  wren = prefabById("fed.s.wren-plan")!,
  rules = { catalog, profile: PLAYER_PROFILE },
  swap = (slot: FighterSlot, to: string): VesselCommand => ({
    ...{ do: "module", slot, to, id: "b2-1" },
  }),
  edit = (ship: ShipPrefabDocumentV1, commands: VesselCommand[]) => {
    const done = editVessel(ship, commands, rules);
    if (!done.ok) throw Error(done.problems.map((p) => p.text).join("; "));
    return done;
  },
  /** What others see: hull, wings and everything on them. */
  outside = (ship: ShipPrefabDocumentV1) => ({
    tiles: ship.volumes.map((v) =>
      v.tiles.map((t) => `${t.shape}${t.x},${t.y}:${t.rot}`).sort(),
    ),
    parts: vesselPieces(ship, catalog)
      .filter((p) => p.kind === "roof" || p.kind === "side")
      .map((p) => `${p.what}@${p.at}:${p.turn}`)
      .sort(),
  });

it("every fighter takes every nose, wings and drive, and stays a ship that flies", () => {
  const wrong: string[] = [];
  for (const ship of SNUB_FIGHTERS) {
    const now = fighterModules(ship)!;
    for (const slot of FIGHTER_SLOTS)
      for (const to of Object.keys(FIGHTER_MODULES[slot])) {
        if (now[slot] === to) continue;
        const done = editVessel(ship, [swap(slot, to)], rules),
          say = (text: string) => wrong.push(`${ship.id} ${to}: ${text}`);
        if (!done.ok) {
          say(done.problems[0]!.text);
          continue;
        }
        const after = done.document;
        expect(fighterModules(after)).toEqual({ ...now, [slot]: to });
        for (const p of validateShipPrefab(after, catalog)) say(p.message);
        const worse = newBuildProblem(ship, after, catalog);
        if (worse) say(worse);
        expect(edit(after, done.undo).document).toEqual(ship);
        const seen = applyExteriorSwaps(
          ship,
          exteriorSwapsOf(prefabExteriorAssetIdForDocument(ship, after))!,
        );
        expect(outside(seen), `${ship.id} ${to}`).toEqual(outside(after));
      }
  }
  expect(wrong).toEqual([]);
}, 60_000);

it("guns keep their name on new wings, and only the machines of the drive are paid for", () => {
  const after = edit(VIREO_PLAN, [
      swap("wings", "kite"),
      swap("nose", "crown"),
      swap("drive", "odd"),
    ]).document,
    order = shipOrder(VIREO_PLAN, after, catalog);
  expect(order.goesIn.map((p) => p.what).sort()).toEqual([
    ...["aux-generator.sm", "ion-drive.salvaged.sm", "solar-array.sm"],
  ]);
  expect(order.comesOut.map((p) => p.what).sort()).toEqual([
    ...["battery.sm", "thrust-block.sm"],
  ]);
  expect(order.moves.map((m) => m.to.id).sort()).toEqual([
    ...["gun-p", "gun-s", "rcs-stern-p", "rcs-stern-s"],
  ]);
  expect(order.modules).toHaveLength(3);
  // The window tells the server only the way from the one ship to the other.
  const commands = orderCommands(VIREO_PLAN, after, catalog),
    { required } = buildOrderMaterials(order, catalog, () => 1e6),
    steps = buildQueueSteps(
      ...([VIREO_PLAN, after, commands, catalog] as const),
      ...([BUILD_DRONE_SPECS.station, 4, required] as const),
    );
  expect(edit(VIREO_PLAN, commands).document).toEqual(after);
  expect(steps.map((s) => s.label)).toEqual([
    "Nose: round",
    "Wings: reaching forward",
    "Drive: odd pair",
  ]);
  // What one step frees and a later one needs is not paid for.
  const used: Record<string, number> = {};
  for (const { materialBill, keepBill } of steps)
    addBill(addBill(used, materialBill), keepBill ?? {}, -1);
  expect(used).toEqual(required);
});

it("a new drive and own lines under the floor go into one order, and lines to the old one end", () => {
  const { revision } = catalog,
    lay = (ship: ShipPrefabDocumentV1, from: string, to: string) => {
      const done = editDesignLines(
        ship,
        {
          ...{ do: "lay-line", kind: "power", corners: [] },
          ...{ from: `mount:${from}`, to: `mount:${to}` },
        },
        catalog,
      );
      if ("refusal" in done) throw Error(done.refusal);
      return done.document;
    },
    ends = (ship: ShipPrefabDocumentV1) =>
      designLines(ship, revision)
        .routes.filter((r) => r.networkKind === "power")
        .map((r) => `${r.fromNodeId} ${r.toNodeId}`.replaceAll("mount:", "")),
    // Own lines already: one to a machine that stays, one to an engine that goes.
    before = lay(lay(VIREO_PLAN, "core", "helm"), "gun-s", "main-s"),
    swapped = edit(before, [
      swap("nose", "crown"),
      swap("wings", "kite"),
      swap("drive", "odd"),
    ]).document;
  expect(ends(before)).toEqual(
    expect.arrayContaining(["core helm", "gun-s main-s"]),
  );
  // Nobody has to lay anything for a new engine: it gets its standard line.
  expect(ends(swapped)).toEqual(
    expect.arrayContaining(["core helm", "reactor b2-1-main-s"]),
  );
  expect(ends(swapped).filter((r) => / main-s$/.test(r))).toEqual([]);

  const after = lay(swapped, "gun-s", "b2-1-main-s"),
    commands = orderCommands(before, after, catalog),
    done = edit(before, commands),
    order = shipOrder(before, after, catalog),
    { required } = buildOrderMaterials(order, catalog, () => 1e6);
  expect(order).toMatchObject({ lines: true });
  expect(order.modules).toHaveLength(3);
  expect(done.document).toEqual(after);
  expect(ends(done.document)).toContain("gun-s b2-1-main-s");
  expect(edit(after, done.undo).document).toEqual(before);
  expect(
    buildQueueSteps(
      ...([before, after, commands, catalog] as const),
      ...([BUILD_DRONE_SPECS.station, 4, required] as const),
    ).map((s) => s.label),
  ).toEqual([
    "Nose: round",
    "Wings: reaching forward",
    "Drive: odd pair",
    "Pipes and cables",
  ]);
});

it("other ships have no such parts, and a nose with more hull on it stays", () => {
  expect(fighterModules(wren)).toBeUndefined();
  expect(editVessel(wren, [swap("nose", "crown")], rules).ok).toBe(false);
  expect(editVessel(VIREO_PLAN, [swap("nose", "lance")], rules).ok).toBe(false);
  expect(editVessel(VIREO_PLAN, [swap("nose", "sharp")], rules).ok).toBe(false);
});
