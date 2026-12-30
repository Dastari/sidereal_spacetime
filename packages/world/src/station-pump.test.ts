import { afterAll, beforeAll, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  editVessel,
  PLAYER_PROFILE,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { gridStorageOf } from "./grid-storage";
import { installAnchoredStation } from "./own-station-trade";
import { pilotedShip } from "./pilot-test-support";
import { currentComponentCatalog } from "./component-catalog";
import { shipBuildHistory } from "./ship-build";
import { gridRoomFor, putGoods } from "./ship-build-queue";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { shipStoresOf } from "./ship-power";
import { newestPlan, requestNewest, wakeNewest } from "./ships-newest";
import { lacksPump, STATION_PUMP } from "./station-pump";

const HEAVY = { timeout: 120_000 };
const core = prefabById("ind.s.station-core")!;
/** As it was sold before it brought a pump. */
const OLD: ShipPrefabDocumentV1 = {
  ...core,
  mounts: core.mounts.filter(({ id }) => id !== "pump"),
};
const changed = (commands: VesselCommand[], doc = OLD) => {
  const edit = editVessel(doc, commands, {
    catalog: shipBuildCatalogFor(revision),
    profile: PLAYER_PROFILE,
  });
  if (!edit.ok) throw Error(edit.problems[0]!.text);
  return edit.document;
};
let revision = "";

let w: ReturnType<typeof pilotedShip>;
let stations = 0;
beforeAll(() => {
  w = pilotedShip("station-pump");
  w.helm(false);
  w.operator((ctx) => (revision = currentComponentCatalog(ctx).revision));
}, 120_000);
afterAll(() => {
  // A module keeps what it knows of a ship by its id.
  w = undefined!;
});

/** The one station of the player, in place of the one before. */
function placed(plan: ShipPrefabDocumentV1) {
  const { db, characterId } = w,
    n = ++stations,
    { systemId, x, y } = w.motion();
  let home = "";
  w.operator((ctx) => {
    for (const old of [...ctx.db.ownStation.characterId.filter(characterId)])
      ctx.db.ownStation.shipId.delete(old.shipId);
    home = installAnchoredStation(
      ctx,
      ctx.db.character.id.find(characterId)!,
      plan,
      "Station 0" + n,
      systemId,
      { x: x + 400 * n, y },
      "placed-station-" + n,
    );
  });
  let row: Record<string, string> = {};
  const plan_ = () => {
    w.operator((ctx) => (row = JSON.parse(newestPlan(ctx, home))));
    return row;
  };
  const doc = () => shipPrefabBinding(db, home)!.doc;
  return {
    ...{ home, doc, plan: plan_ },
    pumps: () =>
      doc().mounts.filter(({ component }) => /coolant-pump/.test(component)),
    /** As `scripts/ships_newest.py apply` does it. */
    apply(operationId: string) {
      const at = plan_();
      w.operator((ctx) =>
        requestNewest(ctx, {
          ...{ shipId: home, operationId, source: at.source! },
          ...{ revision: BigInt(at.revision!), target: at.target! },
        }),
      );
    },
  };
}
/** All that has to be there afterwards. */
function kept(home: string) {
  const { db } = w;
  const boxes = [...db.inventoryContainer.iter()].filter(
    (c) => c.shipId === home,
  );
  return {
    boxes: boxes
      .map(({ id, name, localX, localY }) => [...[id, name, localX, localY]])
      .sort(),
    items: boxes
      .flatMap(({ id }) => [...db.inventoryItem.by_container.filter(id)])
      .map((i) => [i.id, i.definitionId, i.quantity, i.containerId])
      .sort(),
    pose: (({ x, y, heading, systemId }) => ({ x, y, heading, systemId }))(
      shipMotionOf(db, home)!,
    ),
    helm: db.station.shipId.find(home)!.id,
    owner: db.ownStation.shipId.find(home),
    name: db.ship.id.find(home)!.name,
    access: db.gameShipAccess.shipId.find(home)!.characterId,
    credits: [...db.characterWallet.iter()],
  };
}

it(
  "gives a core of before its pump once, and nothing else changes",
  HEAVY,
  () => {
    const s = placed(OLD),
      { db } = w;
    w.operator((ctx) => {
      const { ops } = gridRoomFor(ctx, s.home, { "hull-paint": 5 });
      putGoods(ctx, ctx.db.character.id.find(w.characterId)!, s.home, ops);
    });
    const before = kept(s.home),
      stores = shipStoresOf(db, s.home);
    expect(before.items.length).toBeGreaterThan(0);
    expect(s.plan()).toMatchObject({
      ...{ action: "upgrade", target: STATION_PUMP, custom: true },
    });
    expect(s.pumps()).toEqual([]);

    s.apply("pump-release-1");
    expect(s.pumps()).toEqual(core.mounts.filter(({ id }) => id === "pump"));
    expect(s.doc().mounts).toHaveLength(core.mounts.length);
    expect(kept(s.home)).toEqual(before);
    expect(shipStoresOf(db, s.home)).toEqual(stores);
    expect(gridStorageOf(db, s.home)).toHaveLength(1);
    // An order like any other, so a later rebuild from the orders brings it too.
    expect(shipBuildHistory(db, s.home)).toMatchObject([
      [{ do: "place", id: "pump", at: [10, 2] }],
    ]);
    // What the tool reads afterwards.
    const receipt =
      db.shipOperatorOperation.operationId.find("pump-release-1")!;
    expect(receipt.kind).toBe("upgrade-prefab");
    expect(JSON.parse(receipt.summaryJson)).toMatchObject({
      familyPin: STATION_PUMP,
      target: {
        blueprintSha256: db.constructionInstance.id.find(s.home)!
          .blueprintSha256,
      },
    });

    // The next release finds nothing to do.
    const { revision } = db.constructionInstance.id.find(s.home)!;
    expect(s.plan()).toMatchObject({ action: "current", reason: "" });
    s.apply("pump-release-2");
    expect(s.pumps()).toHaveLength(1);
    expect(db.constructionInstance.id.find(s.home)!.revision).toBe(revision);
  },
);

it("leaves a pump of the owner alone, wherever it stands", HEAVY, () => {
  const own = changed([
    {
      ...{ do: "place", id: "b2-1", what: "coolant-pump.sm" },
      ...{ at: [12, 2], turn: "starboard" },
    },
  ]);
  const s = placed(own);
  expect(s.plan()).toMatchObject({ action: "current" });
  s.apply("pump-own-one");
  expect(s.pumps().map(({ id }) => id)).toEqual(["b2-1"]);
});

it(
  "finds another place when the owner has built on the usual one",
  HEAVY,
  () => {
    const full = changed([
      {
        ...{ do: "place", id: "b2-1", what: "battery.sm" },
        ...{ at: [10, 2], turn: "starboard" },
      },
    ]);
    const s = placed(full);
    s.apply("pump-elsewhere");
    const [pump] = s.pumps();
    expect(pump).toBeDefined();
    expect(pump!.at).not.toEqual([10, 2]);
    expect(s.doc().mounts.some(({ id }) => id === "b2-1")).toBe(true);
    expect(lacksPump(s.doc(), shipPrefabBinding(w.db, s.home)!.catalog)).toBe(
      false,
    );
  },
);

it(
  "waits for the helm and for the drones, then finishes by itself",
  HEAVY,
  () => {
    const s = placed(OLD),
      { db } = w;
    const sit = (occupantId: string) =>
      w.operator((ctx) => {
        const helm = ctx.db.station.shipId.find(s.home)!;
        ctx.db.station.id.update({ ...helm, occupantId });
      });
    sit(w.characterId);
    expect(s.plan()).toMatchObject({ action: "wait", reason: "occupied helm" });
    s.apply("pump-later");
    expect(s.pumps()).toEqual([]);
    const wake = () => {
      const row = db.shipNewestWake.shipId.find(s.home)!;
      // The server itself calls it.
      w.operator((ctx) =>
        wakeNewest(
          new Proxy(ctx, {
            get: (of, key) =>
              Reflect.get(of, key === "sender" ? "databaseIdentity" : key, of),
          }),
          { wake: row },
        ),
      );
    };
    wake();
    expect(s.pumps()).toEqual([]);
    sit("");
    wake();
    expect(s.pumps()).toHaveLength(1);
    expect(db.shipNewestWake.shipId.find(s.home)).toBeFalsy();
  },
);
