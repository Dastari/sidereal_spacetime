import { pickProjected } from "@sidereal/render/object-on-screen";
import { expect, test } from "vitest";
import { shipTips, spaceTips } from "./ship-tips";
import {
  boxAt,
  projectedTips,
  type TipOffer,
  type TipCommand,
  readObjectTip,
  shownAction,
  type TipInput,
  type TipObject,
} from "./object-tip";

const crate: TipObject = {
  id: "crate",
  name: "Crate",
  box: boxAt(0, 1),
  offers: [
    {
      id: "open",
      label: "Open",
      verb: "crate",
      distanceM: 1,
      reachM: 2,
      run: { kind: "container", id: "crate" },
    },
  ],
};
const here: TipInput = {
  near: [crate],
  object: () => undefined,
  at: { x: 0, y: 0 },
  facing: 0,
  actor: { pose: "standing" },
  mode: "pointer",
};

test("a mouse needs a hit or selection, switching to a stick restores the nearest offer", () => {
  expect(readObjectTip({ ...here, previous: crate.id })).toBeUndefined();
  expect(readObjectTip({ ...here, mode: "nearest" })?.object).toBe(crate);
  expect(readObjectTip({ ...here, selected: crate.id })?.by).toBe("selected");
  const tip = readObjectTip({ ...here, pointer: crate.id })!;
  expect(tip.by).toBe("pointer");
  expect(shownAction(tip, undefined, "open")).toBe(false);
  expect(shownAction(tip, { id: "other", rows: tip.rows }, "open")).toBe(false);
  expect(shownAction(tip, { id: crate.id, rows: tip.rows }, "open")).toBe(true);
});

test("a private offer with no scene object stays available while the mouse is away", () => {
  const personal = { ...crate, id: "law", personal: true };
  const input = { ...here, near: [crate, personal] };
  expect(readObjectTip(input)?.object).toBe(personal);
  expect(readObjectTip({ ...input, pointer: crate.id })?.object).toBe(crate);
});

test("aiming ignores selection and nearness, keeping only passage controls under the pointer", () => {
  const door: TipObject = {
    ...crate,
    id: "door",
    offers: [
      ...crate.offers,
      {
        id: "door",
        label: "Open door",
        verb: "door",
        distanceM: 1,
        reachM: 2,
        run: { kind: "door", id: "door" },
      },
    ],
  };
  const aim: TipInput = {
    ...here,
    mode: "aim",
    near: [crate, door],
    selected: crate.id,
  };
  expect(readObjectTip(aim)).toBeUndefined();
  expect(readObjectTip({ ...aim, pointer: crate.id })).toBeUndefined();
  expect(readObjectTip({ ...aim, pointer: door.id })?.rows).toMatchObject([
    { key: "E", id: "door" },
  ]);
});

test("every object command has a mouse route even without a mesh or id prefix", () => {
  // Each new command must supply a sample. The bare id is how a station
  // store, quay or landing slot identifies a crate that can be lifted.
  const id = "8a52fb31";
  const samples = {
    stand: ["stand", { kind: "stand" }],
    helm: ["helm", { kind: "helm" }],
    object: ["switch", { kind: "object", action: "switch:on" }],
    seat: ["sit", { kind: "seat", objectId: id }],
    treatment: ["lie", { kind: "treatment", objectId: id, expectedPrice: 0 }],
    place: [
      "sit",
      { kind: "place", objectId: id, action: "sit", revision: 0n },
    ],
    button: ["button", { kind: "button", shipId: id, deviceId: id }],
    panel: ["screen", { kind: "panel", panel: "talk" }],
    container: ["crate", { kind: "container", id }],
    "take-all": ["salvage", { kind: "take-all", id }],
    storage: [
      "rack",
      { kind: "storage", containerId: id, shortcut: { id: "equip-weapon" } },
    ],
    fixture: [
      "screen",
      { kind: "fixture", action: { id, service: "machine", label: "Open" } },
    ],
    lock: ["button", { kind: "lock", id }],
    door: ["door", { kind: "door", id }],
    lift: ["lift", { kind: "lift", id, deck: 2 }],
    airlock: ["board", { kind: "airlock", stationId: id }],
    shuttle: ["board", { kind: "shuttle" }],
    drill: ["switch", { kind: "drill", on: true }],
    screen: ["switch", { kind: "screen", screenId: id, slot: 1, cameraId: id }],
    "ship-screen": ["switch", { kind: "ship-screen", slot: id, cameraId: id }],
    beam: ["salvage", { kind: "beam", pile: id }],
    "repair-machine": [
      "screen",
      { kind: "repair-machine", lineId: id, machineId: id },
    ],
    collect: ["salvage", { kind: "collect", pile: id }],
    carry: ["pick-up", { kind: "carry", action: "lift", what: "crate", id }],
    tractor: [
      "crate",
      {
        kind: "tractor",
        action: "engage",
        targetKind: "cargo_crate",
        targetId: id,
      },
    ],
    "drone-collect": ["salvage", { kind: "drone-collect", pile: id }],
    "mine-start": ["salvage", { kind: "mine-start", rockId: id }],
    carve: ["salvage", { kind: "carve", rockId: id }],
    "mine-stop": ["salvage", { kind: "mine-stop" }],
    "mine-find": ["salvage", { kind: "mine-find", rockId: id }],
  } satisfies {
    [K in TipCommand["kind"]]: [
      TipOffer["verb"],
      Extract<TipCommand, { kind: K }>,
    ];
  };
  for (const [verb, run] of Object.values(samples)) {
    const own = verb === "stand";
    const thing: TipObject = {
      id,
      name: run.kind,
      own,
      box: boxAt(0, 1, 0.1),
      offers: [
        { verb, run, label: run.kind, id: run.kind, distanceM: 1, reachM: 2 },
      ],
    };
    const input: TipInput = {
      ...here,
      near: [thing],
      actor: { pose: own ? "seated" : "standing" },
    };
    const areas = projectedTips(input, "pointer");
    const at = (x: number) =>
      pickProjected(areas, x, 40, undefined, ({ box }) => ({
        x: 60 + box[0] * 40,
        y: box[1] * 40,
        w: (box[3] - box[0]) * 40,
        h: (box[4] - box[1]) * 40,
      }))?.id;
    expect(at(4), run.kind).toBeUndefined();
    expect(at(70), run.kind).toBe(own ? undefined : id);
    const shown = readObjectTip({ ...input, pointer: at(70) });
    expect(shown?.commands.get(run.kind), run.kind).toEqual(run);
    if (!own) expect(readObjectTip(input), run.kind).toBeUndefined();
  }
  const holder = {
    id: "s:d:helm/extinguisher-holder",
    kind: "holder",
    x: 0,
    y: 1,
    dx: 0,
    dy: -1,
  };
  const storage = (fireScene: (typeof holder)[]) =>
    shipTips({
      at: here.at,
      fireScene,
      containers: [{ id, name: "Holder", placedObjectId: holder.id }],
      interactions: [],
      cargo: [],
      machines: [],
      ground: [],
      details: () => undefined,
    }).near[0]!;
  const wall = storage([holder]);
  expect(projectedTips({ ...here, near: [wall] }, "pointer")).toEqual([wall]);
  expect(wall.box[1]).toBeCloseTo(0.6);
  const noArea = storage([]);
  const other = { ...noArea, id: "other", box: boxAt(0, 2, 0, 0, 0) };
  const input = { ...here, near: [other, noArea] };
  expect(projectedTips(input, "pointer")).toHaveLength(0);
  expect(readObjectTip(input)?.object).toBe(noArea);
  expect(readObjectTip({ ...input, mode: "aim" })).toBeUndefined();
});

test("offers the door a suit floats at without pointing, also with a gun in hand", () => {
  const hatch = spaceTips({
    ship: { x: 0, y: 0, heading: 0 } as never,
    hatch: {
      id: "T1",
      stationId: "s",
      name: "Airlock",
      label: "Go into Keystone",
      x: 0,
      y: 5,
    },
  });
  const actor = { pose: "space", dead: false } as const;
  const crate = { ...hatch[0]!, id: "crate", facingBody: undefined };
  const input = {
    near: [crate, ...hatch],
    object: () => undefined,
    actor,
    at: { x: 0, y: 0 },
    facing: 0,
  };
  for (const mode of ["pointer", "aim", "nearest"] as const)
    expect(
      readObjectTip({ ...input, near: hatch, mode })?.commands.get("airlock"),
    ).toEqual({ kind: "airlock", stationId: "s" });
  expect(readObjectTip({ ...input, mode: "pointer" })?.object.id).toBe(
    "hatch:T1",
  );
});
