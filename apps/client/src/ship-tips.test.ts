import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { BASTION_PLAN, WREN_PLAN, prefabById } from "@sidereal/content/prefabs";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { shipToWorld } from "@sidereal/sim/eva";
import { stationThingId } from "@sidereal/content/station-things";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { expect, it } from "vitest";
import {
  boxAt,
  ownSeatObject,
  readObjectTip,
  type TipObject,
} from "./object-tip";
import { prefabObjectDetails } from "./prefab-objects";
import { logicButtonAction, publishedExteriorModels } from "./eva";
import { prefabStorageSocketKey } from "./container-selection";
import { lineStores } from "./station-factory";
import {
  HELM_OBJECT,
  shipObjectBoxes,
  shipTips,
  weaponStorageTips,
} from "./ship-tips";

const REST = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
it("puts the tag of a crate where the crate stands, not where the plan counts from (#1241)", () => {
  const cargo = {
    id: "crate",
    sizeClass: "cargo-crate-medium",
    x: 5,
    y: -2,
    baseZm: 0,
    quarterTurns: 0,
  };
  const [x, y] = prefabToShipMetres(WREN_PLAN)([6, -1.5]);
  const tips = shipTips({
    owner: true,
    at: { x, y: y - 2 },
    ship: {
      doc: WREN_PLAN,
      catalog: defaultPrefabComponentCatalog(),
      furnishings: {},
    },
    interactions: [],
    containers: [{ id: "crate", name: "Medium crate", placedObjectId: "" }],
    cargo: [cargo],
    ground: [],
    machines: [],
    details: () => undefined,
  });
  expect(tips.near[0].offers.map((o) => o.id)).toEqual([
    "open-storage",
    "manage-lock",
  ]);
  const [minX, minY, , maxX, maxY] = tips.near[0]!.box;
  expect((minX + maxX) / 2).toBeCloseTo(x);
  expect((minY + maxY) / 2).toBeCloseTo(y);
  // It lies along the ship.
  expect(maxX - minX).toBeCloseTo(1);
  expect(maxY - minY).toBeCloseTo(2);
});

it("says of a crate for another station that it is sealed, not that something is in the way (#1438)", () => {
  const crate = { sizeClass: "cargo-crate-half", x: 5, y: -2, baseZm: 1.5 },
    tips = (sealed: boolean) =>
      shipTips({
        ...{ at: { x: 0, y: 0 }, interactions: [], containers: [] },
        cargo: [{ ...crate, id: "a", quarterTurns: 0, sealed }],
        ...{ ground: [], machines: [] },
        details: () => ({ name: "Crate", actions: [] }) as any,
      }).object("cargo:a")!.offers[0]!;
  expect(tips(true)).toMatchObject({ refusal: "It is sealed" });
  expect(tips(true).blocked).toBeFalsy();
  expect(tips(false).blocked).toBe(true);
  expect(tips(false).refusal).toBeUndefined();
});

it("offers the helm at the console before the switch of the console", () => {
  const at = { x: 0, y: 4 };
  const offers = (sits?: "helm") =>
    shipTips({
      at,
      ship: {
        doc: WREN_PLAN,
        catalog: defaultPrefabComponentCatalog(),
        furnishings: {},
      },
      interactions: [],
      helm: { ...at, taken: false },
      sits,
      containers: [],
      cargo: [],
      ground: [],
      machines: [],
      details: () =>
        ({
          name: "Navigation console SM",
          distance: 0,
          actions: [
            { id: "switch:helm:off", label: "Switch off", enabled: true },
          ],
        }) as unknown as ReturnType<Parameters<typeof shipTips>[0]["details"]>,
    })
      .object(HELM_OBJECT)!
      .offers.map(({ label }) => label);
  expect(offers()).toEqual(["Take the helm", "Switch off"]);
  expect(offers("helm")).toEqual(["Leave the helm", "Switch off"]);
});

it("the shut door of a lock comes before the crate beside it (#2485)", () => {
  const logic = shipLogicModel(
      prefabById("cry.m.shard-plan")!,
      defaultPrefabComponentCatalog(),
    )!,
    [x, y] = logic.doors.find((d) => d.innerRoom === "hold")!.center,
    // In the hold, which has no other door.
    at = { x, y: y - 0.65 };
  const first = (open: boolean) => {
    const rows = [
      [
        "lock-controller",
        "airlock-controller",
        open ? "pressurised" : "vacuum",
      ],
      ...logic.doors
        .filter((d) => !d.exterior)
        .map((d) => [d.deviceId, "door", ""]),
    ].map(([deviceId, kind, state]) => ({
      ...{ shipId: "ship", deviceId: deviceId!, kind: kind!, state: state! },
      ...{ light: "", open, endsMicros: 0n, pressedMicros: 0n },
    }));
    return readObjectTip({
      ...shipTips({
        ...{ at, interactions: [], containers: [], cargo: [], ground: [] },
        ...{ details: () => undefined, logic, shipId: "ship", owner: true },
        button: logicButtonAction({
          ...{ shipId: "ship", logic, aboard: [at.x, at.y], rows },
        }),
        machines: [
          {
            ...{ id: "crate", name: "Medium crate" },
            box: [at.x - 0.5, at.y, 0, at.x + 0.5, at.y + 0.1, 1],
            offers: [
              {
                ...{ id: "open", verb: "crate", label: "Open", reachM: 5 },
                ...{ distanceM: 0, run: { kind: "container", id: "crate" } },
              },
            ],
          },
        ],
      }),
      ...{ actor: { pose: "standing" }, at, facing: 0 },
    })?.rows[0]?.label;
  };
  expect(first(false)).toBe("Open inner door");
  expect(first(true)).toBe("Open");
});

it("a crate in the own beam is what E means, though a shelf is nearer", () => {
  const offer = (id: string, refusal?: string) => ({
    ...{ id, verb: "crate" as const, label: id, distanceM: 1, reachM: 5 },
    ...{ refusal, run: { kind: "container" as const, id } },
  });
  const read = (pointer?: string) =>
    readObjectTip({
      ...shipTips({
        ...{ at: { x: 0, y: 0 }, interactions: [], containers: [] },
        ...{ cargo: [], ground: [], details: () => undefined },
        machines: [
          {
            ...{ id: "shelf", name: "Shelf", box: [0, 0, 0, 1, 1, 1] },
            offers: [offer("open")],
          },
        ],
        carried: { id: "crate", name: "Medium crate", x: 2, y: 0 },
        tractorOffers: () => [offer("set-down"), offer("turn")],
      }),
      ...{ actor: { pose: "standing" }, at: { x: 0, y: 0 }, facing: 0 },
      pointer,
    })!;
  expect(read()).toMatchObject({
    by: "held",
    rows: [
      { id: "set-down", key: "E" },
      { id: "turn", key: "X" },
    ],
  });
  expect(read("shelf").rows).toMatchObject([{ id: "open", key: "E" }]);
});

it("in a dark ship the reactor beside the player shows its key without being pointed at", () => {
  const actions = [
    { id: "hand-start:r", label: "Hold to start by hand", enabled: true },
  ];
  const { near } = shipTips({
    at: { x: 0, y: 0 },
    ship: {
      doc: WREN_PLAN,
      catalog: defaultPrefabComponentCatalog(),
      furnishings: {},
    },
    interactions: [],
    containers: [],
    cargo: [],
    ground: [],
    machines: [],
    reactors: ["mount:reactor"],
    details: () =>
      ({ name: "Reactor", stats: [], actions, distance: 0 }) as never,
  });
  expect(near.map((o) => o.offers.map((offer) => offer.label))).toEqual([
    ["Hold to start by hand"],
  ]);
});

it("E on a distant rock never makes the pilot leave the helm (#2819)", () => {
  const at = { x: 0, y: 0 };
  const read = (distanceM: number, pointer?: string, selected?: string) =>
    readObjectTip({
      actor: { pose: "helm" },
      at,
      facing: 0,
      pointer,
      selected,
      object: () => undefined,
      near: [
        ownSeatObject("helm", at),
        {
          id: "rock",
          name: "Asteroid",
          farOff: true,
          quiet: true,
          box: boxAt(distanceM, 0),
          offers: [
            {
              id: "mine-start",
              label: "Mine",
              verb: "salvage",
              distanceM,
              reachM: 100,
              run: { kind: "mine-start", rockId: "rock" },
            },
          ],
        },
      ],
    })!;
  for (const tip of [read(101, "rock"), read(101, undefined, "rock")]) {
    expect(tip.rows).toMatchObject([{ allowed: false, why: "Too far away" }]);
    expect(tip.leave?.key).toBeUndefined();
    expect(tip.commands.get("leave-helm")).toEqual({ kind: "helm" });
    expect(tip.commands.has("mine-start")).toBe(false);
  }
  expect(read(99, "rock").rows[0]).toMatchObject({
    id: "mine-start",
    key: "E",
  });
  expect(read(101).rows[0]).toMatchObject({ id: "leave-helm", key: "E" });
});

it("a gun of the own ship: switched from the helm by a click, and E still leaves the helm", () => {
  const catalog = defaultPrefabComponentCatalog(),
    ship = { doc: BASTION_PLAN, catalog, furnishings: {} },
    gun = BASTION_PLAN.mounts.find((m) => m.id === "flak")!,
    id = `prefab:mount:${gun.id}`,
    at = { x: 0, y: 0 };
  const shelf: TipObject = {
    ...{ id: "shelf", name: "Shelf", box: [0, 0, 0, 1, 1, 1] },
    offers: [
      {
        ...{ id: "open", verb: "crate", label: "Open" },
        ...{ distanceM: 0, reachM: 2 },
        run: { kind: "container", id: "shelf" },
      },
    ],
  };
  const read = (sits?: "helm", selected = id) => {
    const tips = shipTips({
      ...{ at, ship, sits, interactions: [], containers: [], cargo: [] },
      ...{ ground: [], machines: [shelf] },
      details: (of) =>
        prefabObjectDetails(
          ...([of, BASTION_PLAN, catalog, "owner"] as const),
          {
            shipId: "ship",
            switches: [
              {
                ...{ shipId: "ship", mountId: gun.id, deviceId: "d" },
                ...{
                  reachable: false,
                  atConsole: !!sits,
                  enabled: true,
                  revision: 0n,
                },
              },
            ],
          },
          { localX: 0, localY: 0 },
        ),
    });
    return readObjectTip({
      ...tips,
      ...{ at, facing: 0, selected },
      actor: { pose: sits ?? "standing" },
    });
  };
  const helm = read("helm")!;
  expect(helm.rows).toMatchObject([{ label: "Switch off", allowed: true }]);
  expect(helm.rows[0]!.key).toBeUndefined();
  expect(helm.leave).toMatchObject({ label: "Leave the helm", key: "E" });
  expect(helm.commands.get("leave-helm")).toEqual({ kind: "helm" });
  // What needs hands says nothing there: the helm itself is shown, with the same key.
  expect(read("helm", shelf.id)!.rows).toMatchObject([{ id: "leave-helm" }]);
  expect(read(undefined, shelf.id)!.rows).toMatchObject([{ id: "open" }]);
  expect(read()!.rows).toMatchObject([
    { label: "Switch off", allowed: false, why: "Only at a console" },
  ]);
});

it("puts the tag of a weapon at the weapon on a spacewalk, so the pointer can choose", () => {
  const ship = publishedExteriorModels(
      "prefab:" + BASTION_PLAN.id,
      BigInt(BASTION_PLAN.revision),
    )!.ship,
    at = { x: 7.6, y: 6.8 },
    [gun, launcher] = weaponStorageTips({
      containers: ["rail-s", "missiles-s"].map((id) => ({
        id,
        name: id,
        placedObjectId: `ship:deck:${id}/ammo`,
      })),
      ship,
      pose: { ...REST, id: "ship" },
      other: () => undefined,
      at,
    });
  expect(launcher!.box[0]).toBeCloseTo(3);
  expect(launcher!.box[4]).toBeCloseTo(9);
  const meant = (pointer?: string) =>
    readObjectTip({
      near: [gun!, launcher!],
      object: () => undefined,
      actor: { pose: "space", dead: false },
      at,
      facing: 0,
      pointer,
    })?.object.name;
  expect(meant()).toBe("rail-s");
  expect(meant(launcher!.id)).toBe("missiles-s");
});

it("puts the tag of a friend's launcher where the friend's ship is (#1765)", () => {
  const ship = publishedExteriorModels(
      "prefab:" + BASTION_PLAN.id,
      BigInt(BASTION_PLAN.revision),
    )!.ship,
    pose = { ...REST, id: "mine", x: 100, y: 40, heading: 0.4 },
    theirs = { ...REST, x: 130, y: 60, heading: 2 },
    containers = [
      { id: "box", name: "Launcher", placedObjectId: "ship:d:missiles-s/ammo" },
    ],
    // The same place on a ship that is not turned.
    [plain] = weaponStorageTips({
      ...{ containers, ship, at: { x: 0, y: 0 }, other: () => undefined },
      pose: { ...pose, id: "ship" },
    }),
    middle = (box: readonly number[]): [number, number] => [
      (box[0]! + box[3]!) / 2,
      (box[1]! + box[4]!) / 2,
    ],
    [tip] = weaponStorageTips({
      ...{ containers, pose, at: { x: 0, y: 0 } },
      other: (id) => (id === "ship" ? { pose: theirs, ship } : undefined),
    }),
    seen = shipToWorld(pose, middle(tip!.box)),
    real = shipToWorld(theirs, middle(plain!.box));
  expect(seen[0]).toBeCloseTo(real[0]);
  expect(seen[1]).toBeCloseTo(real[1]);
  expect(tip!.offers[0]).toMatchObject({
    run: { kind: "container", id: "box" },
  });
});

it("somebody else's locker says whose it is not, near and far (#1580)", () => {
  const ship = {
      doc: BASTION_PLAN,
      catalog: defaultPrefabComponentCatalog(),
      furnishings: {},
    },
    locker = [...shipObjectBoxes(ship).keys()].find((id) =>
      prefabStorageSocketKey(id, ship)?.includes("locker"),
    )!;
  const read = (foreign: boolean, distance: number, ownersOnly = false) =>
    readObjectTip({
      ...shipTips({
        ...{ at: { x: 0, y: 0 }, ship, foreign, interactions: [] },
        ownersOnly: () => ownersOnly,
        ...{ containers: [], cargo: [], ground: [], machines: [] },
        details: () =>
          ({
            ...{ name: "Suit locker", distance },
            actions: [
              { id: "open-storage", label: "Open SUIT LOCKER", enabled: false },
            ],
          }) as unknown as ReturnType<
            Parameters<typeof shipTips>[0]["details"]
          >,
      }),
      ...{ actor: { pose: "standing" }, at: { x: 0, y: 0 }, facing: 0 },
      selected: locker,
    })!.rows;
  for (const distance of [0.5, 8])
    expect(read(true, distance)).toMatchObject([
      { id: "open-storage", allowed: false, why: "Not your ship" },
    ]);
  expect(read(false, 8)).toMatchObject([{ why: "Too far away" }]);
  // A friend with the right to the cargo, at the clothes of the owner.
  expect(read(false, 0.5, true)).toMatchObject([
    { allowed: false, why: "Only for the owner of the ship" },
  ]);
});

it("a large crate of a line opens under the id the picture knows, and says when it is too far (#1732)", () => {
  const design = lineDesign("bastion-iron")!,
    id = stationThingId("store", "s/bastion-iron#ore"),
    row = {
      ...{ id: "s/bastion-iron", instanceId: "s", deckId: "d" },
      ...{ designId: design.id, name: design.name, x: 0, y: 0 },
      ...{ layoutJson: JSON.stringify(design.layout), stateJson: "{}" },
      ...{ stockJson: "{}", savedMicros: 0n, mayOrder: true },
      cratesJson: JSON.stringify({ ore: "box" }),
    };
  const stores = lineStores("d", [row]);
  expect(stores.map((s) => s.id)).toEqual([id]);
  expect(lineStores("another", [row])).toEqual([]);
  const [x0, y0] = stores[0]!.box,
    read = (near: boolean, foreign = false) => {
      const at = near ? { x: x0 - 0.5, y: y0 } : { x: x0 - 9, y: y0 };
      return readObjectTip({
        ...shipTips({
          ...{ at, interactions: [], cargo: [], ground: [], machines: [] },
          ...{ stores, foreign, details: () => undefined },
          containers: near
            ? [{ id: "box", name: "Ore crate", placedObjectId: "" }]
            : [],
        }),
        ...{ actor: { pose: "standing" }, at, facing: 0, selected: id },
      })!;
    };
  expect(read(true)).toMatchObject({
    object: { id },
    rows: [
      { id: "open-storage", allowed: true, label: "Open", object: "Ore crate" },
    ],
  });
  expect(read(true).commands.get("open-storage")).toMatchObject({
    kind: "container",
    id: "box",
  });
  expect(read(false)).toMatchObject({
    object: { id },
    rows: [{ allowed: false, why: "Too far away" }],
  });
  expect(read(false, true).rows).toMatchObject([{ why: "Not your ship" }]);
});

it("a guest reads at the fuel tank why their canister stays full", () => {
  const read = (refusal?: string) =>
    shipTips({
      ...{ at: { x: 0, y: 0 }, interactions: [], cargo: [], ground: [] },
      machines: [],
      containers: [{ id: "tank", name: "Fuel tank", placedObjectId: "tank" }],
      shortcuts: () => [
        { id: "fill-tank", label: "Fill from canister", refusal },
      ],
      details: () => undefined,
    }).near[0]!.offers.map((offer) => [offer.label, offer.refusal]);
  expect(read("Not your ship")).toEqual([
    [expect.stringMatching(/^Open/), undefined],
    ["Fill from canister", "Not your ship"],
  ]);
  expect(read()[1]).toEqual(["Fill from canister", undefined]);
});

it("turns the cameras of the ship at the desk with a click, and leaves the key to the helm", () => {
  const catalog = defaultPrefabComponentCatalog(),
    ship = { doc: BASTION_PLAN, catalog, furnishings: {} },
    desk = (cameras?: boolean) =>
      shipTips({
        at: { x: 0, y: 17 },
        ship,
        ...{ interactions: [], containers: [], cargo: [], ground: [] },
        machines: [],
        cameras,
        details: () => undefined,
      }).near.flatMap(({ offers }) => offers);
  expect(desk()).toEqual([]);
  expect(desk(true)).toMatchObject([
    {
      label: "Next camera",
      clickOnly: true,
      run: { kind: "ship-screen", slot: "post-front/main:0", cameraId: "next" },
    },
    {
      label: "Previous camera",
      clickOnly: true,
      run: { cameraId: "previous" },
    },
  ]);
});

it("pointing at the side console body offers its main page by rights, and leaves the decorative opposite console unselectable", () => {
  const catalog = defaultPrefabComponentCatalog(),
    ship = { doc: BASTION_PLAN, catalog, furnishings: {} },
    boxes = shipObjectBoxes(ship),
    sideObjs = [...boxes.keys()].filter((id) => {
      const box = boxes.get(id)!;
      return box[5] > 1.1 && Math.abs(box[3] - box[0]) < 0.7;
    });
  const ask = (opts: { owner?: boolean; cameras?: boolean }) =>
    shipTips({
      at: { x: 0.4, y: 17 },
      ship,
      ...{ interactions: [], containers: [], cargo: [], ground: [] },
      machines: [],
      ...opts,
      details: (id) => ({
        placementId: id,
        name: "Command post, side",
        category: "Furniture",
        stats: [],
        actions: [],
      }),
    });
  const ownerHits = sideObjs.flatMap((id) => {
    const offers = ask({ owner: true, cameras: true }).object(id)?.offers ?? [];
    return offers.length ? [{ id, offers }] : [];
  });
  expect(ownerHits).toHaveLength(1);
  expect(ownerHits[0]!.offers[0]).toMatchObject({
    id: "use-screen",
    run: {
      kind: "panel",
      panel: expect.stringContaining("page:post-s/side|power"),
    },
  });
  const crewHits = sideObjs.flatMap((id) => {
    const offers =
      ask({ owner: false, cameras: true }).object(id)?.offers ?? [];
    return offers.length ? [{ id, offers }] : [];
  });
  expect(crewHits).toHaveLength(1);
  expect(crewHits[0]!.offers[0]).toMatchObject({
    id: "use-screen",
    run: {
      kind: "panel",
      panel: expect.stringContaining("post-s/watch|cameras"),
    },
  });
  // Guest sees no action on either side console body.
  expect(
    sideObjs.flatMap(
      (id) => ask({ owner: false, cameras: false }).object(id)?.offers ?? [],
    ),
  ).toEqual([]);
});
