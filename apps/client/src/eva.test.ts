import { airlockReadout } from "./airlock-readout";
import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  EVA,
  prefabEvaModel,
  shipToWorld,
  worldToShip,
} from "@sidereal/sim/eva";
import {
  inChamber,
  inDoorway,
  shipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import {
  evaReserves,
  evaStatusLabel,
  breathSeconds,
  suitWarning,
  visorClosedItself,
  evaControlFrame,
  evaBodiesForScene,
  exteriorButtonAction,
  doorReadings,
  exteriorHatches,
  exteriorLogicPresentation,
  publishedExteriorModels,
  evaHomeVisit,
  evaScene,
  hullBeside,
  localAimAngle,
  airlockNotice,
  logicButtonAction,
  logicDoorStates,
  doorPanelAction,
  doorPanelCommands,
  logicPanelLights,
  worldAimAngle,
  type EvaBodyRow,
  type ShipLogicRow,
} from "./eva";

const catalog = defaultPrefabComponentCatalog();
const wren = prefabById("fed.s.wren")!;
const model = prefabEvaModel(wren, catalog);
const logic = shipLogicModel(wren, catalog)!;
const lock = model.entries[0];
const ship = {
  id: "wren",
  x: 100,
  y: -20,
  vx: 3,
  vy: 0,
  heading: 0.6,
  omega: 0,
};
const body = (over: Partial<EvaBodyRow> = {}): EvaBodyRow => ({
  characterId: "cap",
  phase: "local",
  x: 0,
  y: 0,
  vx: 3,
  vy: 0,
  heading: 0.6,
  anchorShipId: "wren",
  localX: 7,
  localY: 1,
  localHeading: 0.2,
  forward: 0,
  strafe: 0,
  turn: 0,
  walking: false,
  exitShipId: "wren",
  visitId: "visit-1",
  deckId: "deck",
  returnEndsMicros: 0n,
  stranded: false,
  ...over,
});
const keys = (...codes: string[]) => new Set(codes);
const identity = (h: number, v: number) => ({ dx: h, dy: v });

describe("accepted public exterior interaction", () => {
  it("offers no teleport action at an unactuated closed hatch", () => {
    const doc = PREFAB_SHIPS.find(
      (p) => !p.logic && prefabEvaModel(p, catalog).entries.length > 0,
    )!;
    expect(doc).toBeDefined();
    const model = prefabEvaModel(doc, catalog);
    const target = { ...ship, shipId: "legacy-target" };
    const [x, y] = shipToWorld(target, model.entries[0].outside);
    const action = exteriorButtonAction({
      body: body({
        x,
        y,
        anchorShipId: target.shipId,
        exitShipId: "another-ship",
      }),
      motions: [target],
      descriptions: [
        {
          shipId: target.shipId,
          publishedExteriorAssetId: `prefab:${doc.id}`,
          appearanceRevision: BigInt(doc.revision),
        },
      ],
      rows: [],
    });
    expect(action).toBeUndefined();
  });

  it("uses the target's rotated world frame and requires its accepted public button row", () => {
    const doc = PREFAB_SHIPS.find((p) => p.id === "fed.s.petrel-fleet")!;
    const description = {
      shipId: "target",
      publishedExteriorAssetId: `prefab:${doc.id}`,
      appearanceRevision: BigInt(doc.revision),
    };
    const target = {
      ...ship,
      shipId: "target",
      heading: -1.2,
      x: 280000000.25,
      y: -91000000.125,
    };
    const panel = publishedExteriorModels(
      description.publishedExteriorAssetId,
      description.appearanceRevision,
    )!.logic!.panels.find((p) => p.side === "exterior")!;
    const [x, y] = shipToWorld(target, panel.front);
    const eva = body({
      anchorShipId: "target",
      x,
      y,
      exitShipId: "original",
      localX: 999,
      localY: 999,
    });
    const row: ShipLogicRow = {
      shipId: "target",
      deviceId: panel.deviceId,
      kind: "button",
      state: "green",
      light: "green",
      open: false,
      endsMicros: 0n,
      pressedMicros: 0n,
    };
    const input = {
      body: eva,
      descriptions: [description],
      motions: [target],
      rows: [row],
    };
    expect(exteriorButtonAction(input)).toMatchObject({
      kind: "button",
      shipId: "target",
      deviceId: panel.deviceId,
    });
    expect(exteriorButtonAction({ ...input, rows: [] })).toBeUndefined();
    expect(
      exteriorButtonAction({ ...input, body: { ...eva, phase: "free" } }),
    ).toBeUndefined();
    expect(
      exteriorButtonAction({
        ...input,
        descriptions: [
          {
            ...description,
            appearanceRevision: description.appearanceRevision + 1n,
          },
        ],
      }),
    ).toBeUndefined();
  });

  it("rejects unknown revisions and strips interior device state from remote presentation", () => {
    const doc = PREFAB_SHIPS.find((p) => p.id === "fed.s.petrel-fleet")!;
    const description = {
      shipId: "target",
      publishedExteriorAssetId: `prefab:${doc.id}`,
      appearanceRevision: BigInt(doc.revision),
    };
    const logic = publishedExteriorModels(
      description.publishedExteriorAssetId,
      description.appearanceRevision,
    )!.logic!;
    const rows = [...logic.graph.devices.values()].map(
      (node): ShipLogicRow => ({
        shipId: "target",
        deviceId: node.id,
        kind: node.kind,
        state: "open",
        light: "green",
        open: true,
        endsMicros: 123n,
        pressedMicros: 456n,
      }),
    );
    const presentation = exteriorLogicPresentation([description], rows).get(
      "target",
    )!;
    expect(presentation.fields.size).toBe(0);
    const powered = exteriorLogicPresentation(
      [description],
      rows.map((r) => ({ ...r, light: "field" })),
    ).get("target")!;
    expect([...powered.fields]).toEqual([...presentation.doors.keys()]);
    expect([...presentation.doors.keys()].sort()).toEqual(
      logic.doors
        .filter((d) => d.exterior)
        .map((d) => d.doorId)
        .sort(),
    );
    expect([...presentation.panels.keys()].sort()).toEqual(
      logic.panels
        .filter((p) => p.side === "exterior")
        .map((p) => p.deviceId)
        .sort(),
    );
    expect(
      exteriorLogicPresentation(
        [{ ...description, appearanceRevision: 999n }],
        rows,
      ).size,
    ).toBe(0);
  });
});

describe("same-plane scene", () => {
  it("a body in the loaded ship's frame keeps its accepted local point, floating at deck height", () => {
    const thrust = { forward: -0.8, strafe: 0.3, turn: -0.4 };
    const s = evaScene(body(thrust), ship);
    expect(s).toMatchObject(thrust);
    expect(s.local).toBe(true);
    expect([s.localX, s.localY]).toEqual([7, 1]);
    expect(s.localHeading).toBe(0.2);
    expect(s.phase).toBe("free");
    expect(s.elevation).toBeCloseTo(0.1875 + EVA.floatElevationM, 9);
  });
  it("stands on the station datum at the accepted world point of a pad apron", () => {
    const [x, y] = shipToWorld(ship, [20, -3]);
    const pose = evaScene(
      body({ phase: "bay", anchorShipId: "", walking: true, x, y }),
      ship,
    );
    expect(pose).toMatchObject({
      phase: "maglocked",
      walking: true,
      upright: true,
      elevation: 0,
    });
    expect(pose.localX).toBeCloseTo(20);
    expect(pose.localY).toBeCloseTo(-3);
  });
  it("a free body (or one in another ship's frame) is placed by its world pose", () => {
    const w = shipToWorld(ship, [20, -3]);
    const s = evaScene(
      body({ phase: "free", anchorShipId: "", x: w[0], y: w[1] }),
      ship,
    );
    expect(s.local).toBe(false);
    expect(s.localX).toBeCloseTo(20, 9);
    expect(s.localY).toBeCloseTo(-3, 9);
  });
  it("finds the hull beside a body, also of another ship, and none for whoever flies past", () => {
    const other = { ...ship, x: 160, heading: 2 },
      hullOf = (id: string) => ({
        hull: model,
        pose: id === "wren" ? ship : other,
      }),
      beside = (more: Partial<EvaBodyRow>) =>
        hullBeside(body(more), ship, hullOf);
    // The outermost point of the hull on one side, and a body half a metre further out.
    const [edge] = model.hull
        .flatMap(({ outline }) => outline.outer)
        .sort((a, b) => b[0] - a[0]),
      out: [number, number] = [edge[0] + 0.5, edge[1]],
      at = beside({ localX: out[0], localY: out[1] })!;
    expect(at.x).toBeCloseTo(edge[0], 6);
    expect(at.y).toBeCloseTo(edge[1], 6);
    expect(
      beside({ localX: out[0], localY: out[1], vx: ship.vx + 2 }),
    ).toBeUndefined();
    expect(beside({ localX: out[0] + 0.6, localY: out[1] })).toBeUndefined();
    const [x, y] = shipToWorld(other, out),
      there = beside({ anchorShipId: "kite", x, y })!,
      goal = worldToShip(ship, shipToWorld(other, edge as [number, number]));
    expect(Math.hypot(there.x - goal[0], there.y - goal[1])).toBeLessThan(1e-6);
  });
  it("keeps the home visit while outside", () => {
    expect(evaHomeVisit(body(), { id: "cap", shipId: "wren" })).toMatchObject({
      instanceId: "wren",
      visitId: "visit-1",
    });
    expect(
      evaHomeVisit(body({ exitShipId: "other" }), {
        id: "cap",
        shipId: "wren",
      }),
    ).toBeUndefined();
  });
});

describe("wall buttons (E)", () => {
  const panel = (id: string) => logic.panels.find((p) => p.deviceId === id)!;
  it("offers the right button from the deck and from space, with a label from its wiring", () => {
    expect(
      logicButtonAction({
        shipId: "wren",
        logic,
        aboard: panel("btn-lock-in").front,
      }),
    ).toMatchObject({
      kind: "button",
      deviceId: "btn-lock-in",
      label: "Cycle airlock",
    });
    expect(
      logicButtonAction({
        shipId: "wren",
        logic,
        outside: panel("btn-lock-out").front,
      })?.label,
    ).toBe("Cycle airlock");
    expect(
      logicButtonAction({
        shipId: "wren",
        logic,
        aboard: panel("btn-hall").front,
      })?.label,
    ).toBe("Open airlock (inner door)");
    // An outside panel is not offered from the deck (and vice versa); far away: nothing.
    expect(
      logicButtonAction({
        shipId: "wren",
        logic,
        aboard: panel("btn-lock-out").front,
      }),
    ).not.toMatchObject({ deviceId: "btn-lock-out" });
    expect(
      logicButtonAction({ shipId: "wren", logic, aboard: [0, 0] }),
    ).toBeUndefined();
  });
  it("only offers the panel for the selected wired door", () => {
    const action = logicButtonAction({
      shipId: "wren",
      logic,
      aboard: panel("btn-hall").front,
    });
    expect(doorPanelAction(logic, action, "d-hold")?.deviceId).toBe("btn-hall");
    expect(doorPanelAction(logic, action, "d-bridge")).toBeUndefined();
    expect(doorPanelAction(logic, undefined, "d-hold")).toBeUndefined();
    expect(
      doorPanelCommands(logic, undefined, "d-hold", "wren", []),
    ).toContainEqual(
      expect.objectContaining({ id: "panel:btn-hall", enabled: false }),
    );
    expect(
      doorPanelCommands(logic, action, "d-hold", "wren", []),
    ).toContainEqual(
      expect.objectContaining({ id: "panel:btn-hall", enabled: true }),
    );
  });
  it("offers the button of the lock in a room that opens only onto it", () => {
    const crescent = shipLogicModel(
        prefabById("au.m.crescent-plan")!,
        catalog,
      )!,
      chamber = crescent.chambers[0]!;
    const row = (deviceId: string, over: Partial<ShipLogicRow>) => ({
      shipId: "crescent",
      deviceId,
      kind: "door",
      state: "",
      light: "",
      open: false,
      endsMicros: 0n,
      pressedMicros: 0n,
      ...over,
    });
    const offered = (open: boolean) =>
      crescent.graph.wires
        .get(chamber.controllerId + ".inner")!
        .flatMap(({ device }) => {
          const { center, normal } = crescent.doors.find(
            (d) => d.deviceId === device,
          )!;
          return [0.6, -0.6]
            .map((by): [number, number] => [
              center[0] + normal[0] * by,
              center[1] + normal[1] * by,
            ])
            .filter((at) => !inChamber(chamber, at))
            .map(
              (aboard) =>
                logicButtonAction({
                  shipId: "crescent",
                  logic: crescent,
                  aboard,
                  rows: [
                    row(chamber.controllerId, {
                      kind: "airlock-controller",
                      state: open ? "pressurised" : "vacuum",
                    }),
                    row(device, { open }),
                  ],
                })?.label,
            );
        });
    expect(offered(true).every((label) => !label)).toBe(true);
    expect(offered(false).every((label) => !!label)).toBe(true);
    expect(offered(false)).toContain("Open inner door");
  });
  it("guides the player through an interlocked exit without offering repeated cycles", () => {
    const at = panel("btn-lock-in").front;
    const controller: ShipLogicRow = {
      shipId: "wren",
      deviceId: "lock",
      kind: "airlock-controller",
      state: "pressurised",
      light: "green",
      open: false,
      endsMicros: 0n,
      pressedMicros: 0n,
    };
    const rows = [
      { ...controller, shipId: "other", state: "vacuum" },
      controller,
    ];
    const action = () =>
      logicButtonAction({ shipId: "wren", logic, aboard: at, rows });
    const notice = (p: readonly [number, number] = at) =>
      airlockNotice(rows, "wren", logic, p);
    expect(action()?.label).toBe("Open outer hatch");
    expect(notice()).toBeUndefined();
    expect(
      logicButtonAction({ shipId: "wren", logic, aboard: [3.1, 0], rows }),
    ).toMatchObject({
      label: "Open outer hatch",
      cycle: true,
      deviceId: "btn-lock-in",
    });
    expect(notice([3.1, 0])?.lines[0]).toContain("Press E");
    expect(notice([3.1, 0])?.title).toBe("Outer hatch closed");
    expect(
      logicButtonAction({
        shipId: "wren",
        logic,
        aboard: panel("btn-hall").front,
        rows: [
          ...rows,
          { ...controller, deviceId: "door-inner", kind: "door", open: true },
        ],
      }),
    ).toBeUndefined();
    controller.state = "depressurising";
    expect(action()).toBeUndefined();
    expect(notice([1.9, 0])?.lines[0]).toBe(
      "Step into the airlock to let the door close.",
    );
    expect(notice([1.2, 0])?.lines[0]).toBe(
      "Step back to let the airlock door close.",
    );
    expect(notice()?.title).toBe("Inner door blocked");
    controller.endsMicros = 4000000n;
    // The panel of the airlock counts, and an open hatch is seen.
    expect(notice()).toBeUndefined();
    controller.state = "vacuum";
    controller.endsMicros = 0n;
    expect(notice()).toBeUndefined();
    rows.push({
      ...controller,
      deviceId: "door-outer",
      kind: "door",
      open: true,
    });
    expect(notice([3, 0])).toBeUndefined();
    expect(notice([0, 0])).toBeUndefined();
    // At a station's collar the hatch is open and the chamber keeps its air.
    controller.state = "pressurised";
    expect(notice([3.1, 0])).toBeUndefined();
    expect(action()).toBeUndefined();
    controller.state = "vacuum";
    expect(action()?.label).toBe("Open inner door");
    // Coming in: the button works in the hatch's doorway, but the hatch cannot close on a body.
    expect(action()).not.toHaveProperty("step");
    expect(
      logicButtonAction({ shipId: "wren", logic, aboard: [3, 0], rows }),
    ).toMatchObject({
      label: "Open inner door",
      step: "Step further inside",
    });
    controller.state = "pressurising";
    expect(notice([3, 0])).toMatchObject({
      title: "Outer hatch blocked",
      lines: ["Step further inside to let the hatch close."],
    });
    expect(action()).toBeUndefined();
  });

  it("tells the way clear truly in every airlock: the cycle button is in the chamber, clear of both doors", () => {
    let locks = 0;
    for (const ship of PREFAB_SHIPS) {
      const m = shipLogicModel(ship, catalog);
      for (const chamber of m?.chambers ?? []) {
        locks++;
        const target = (from: string) => m!.graph.wires.get(from)?.[0];
        const doors = ["inner", "outer"].map((side) =>
          m!.doors.find(
            (d) =>
              d.deviceId === target(`${chamber.controllerId}.${side}`)?.device,
          )!,
        );
        const buttons = m!.panels.filter((p) => {
          const wire = target(p.deviceId + ".pressed");
          return (
            p.side === "interior" &&
            wire?.device === chamber.controllerId &&
            wire.port === "cycle"
          );
        });
        expect(buttons.length).toBeGreaterThan(0);
        for (const button of buttons) {
          expect(button.room).toBe(chamber.room);
          for (const door of doors)
            expect(inDoorway(door, button.front)).toBe(false);
        }
      }
    }
    expect(locks).toBeGreaterThan(5);
  });
  it("reads door states and lights from the logic view for the loaded ship only", () => {
    const rows: ShipLogicRow[] = [
      {
        shipId: "wren",
        deviceId: "door-outer",
        kind: "door",
        state: "open",
        light: "off",
        open: true,
        endsMicros: 0n,
        pressedMicros: 0n,
      },
      {
        shipId: "wren",
        deviceId: "btn-lock-in",
        kind: "button",
        state: "red",
        light: "red",
        open: false,
        endsMicros: 0n,
        pressedMicros: 5n,
      },
      {
        shipId: "kite",
        deviceId: "door-inner",
        kind: "door",
        state: "open",
        light: "off",
        open: true,
        endsMicros: 0n,
        pressedMicros: 0n,
      },
    ];
    const { doors, fields, outerOpen } = logicDoorStates(rows, "wren", logic);
    expect(outerOpen).toBe(true);
    expect(logicDoorStates(rows, "kite", logic).outerOpen).toBe(false);
    expect(fields.size).toBe(0);
    const powered = rows.map((row) => ({ ...row, light: "field" }));
    expect([...logicDoorStates(powered, "wren", logic).fields]).toEqual([
      lock.id,
    ]);
    expect(
      logicDoorStates(
        powered.map((row) => ({ ...row, open: false })),
        "wren",
        logic,
      ).fields.size,
    ).toBe(0);
    expect(doors.get(lock.id)).toBe(true);
    expect(doors.get("d-hold")).toBe(false);
    expect(logicPanelLights(rows, "wren").get("btn-lock-in")).toEqual({
      light: "red",
      pressedMicros: 5,
    });
  });
});

describe("remote spacewalkers and aim", () => {
  it("draws other spacewalkers in the own ship frame, never the own body", () => {
    const rows = [
      {
        ...body(),
        characterId: "cap",
        name: "Cap",
        cycling: false,
        dead: false,
        connected: true,
        appearanceJson: "{}",
        equipmentJson: "[]",
        aimActive: false,
        aimAngle: 0,
        shotSequence: 0n,
        shotX: 0,
        shotY: 0,
        shotStruck: false,
      },
      {
        ...body({ localX: 9, localY: 2, forward: -1, strafe: -0.2, turn: 0.1 }),
        characterId: "mate",
        name: "Mate",
        cycling: false,
        dead: false,
        connected: true,
        appearanceJson: "{}",
        equipmentJson: "[]",
        aimActive: false,
        aimAngle: 0,
        shotSequence: 0n,
        shotX: 0,
        shotY: 0,
        shotStruck: false,
      },
    ];
    const out = evaBodiesForScene(rows, "cap", ship, () => ({
      crewAppearance: {} as never,
      heldItem: null,
    }));
    expect(out.map((r) => r.id)).toEqual(["mate"]);
    expect([out[0].localX, out[0].localY]).toEqual([9, 2]);
    expect(out[0].eva).toMatchObject({ forward: -1, strafe: -0.2, turn: 0.1 });
  });
  it("converts aim between the ship frame and the world", () => {
    expect(localAimAngle(worldAimAngle(0.3, 1.1), 1.1)).toBeCloseTo(0.3, 9);
  });
});

describe("door presentation does not depend on protective equipment", () => {
  it("offers only a physical door button, including an unsuited caller", () => {
    expect(
      logicButtonAction({
        shipId: "wren",
        logic,
        aboard: logic.panels.find((p) => p.deviceId === "btn-lock-in")!.front,
      }),
    ).toMatchObject({ kind: "button", deviceId: "btn-lock-in" });
  });
});

it("uses real suit capacities, relative speed and prioritises rescue in the compact HUD", () => {
  const suit = { mode: "hold", helmetSealed: true, sealIntegrity: 1 };
  expect(evaStatusLabel(body(), ship, 0n, suit)).toBe(
    "EVA · Stabilised · 0.0 m/s",
  );
  expect(evaStatusLabel(body(), undefined, 0n, { ...suit, mode: "free" })).toBe(
    "EVA · Free · 3.0 m/s",
  );
  expect(
    evaStatusLabel(body(), ship, 0n, { ...suit, helmetSealed: false }),
  ).toContain("not sealed");
  expect(evaStatusLabel(body({ stranded: true }), ship, 0n, suit)).toContain(
    "Stranded",
  );
  expect(
    evaStatusLabel(
      body({ stranded: true, returnEndsMicros: 3100000n }),
      ship,
      1000000n,
      suit,
    ),
  ).toBe("Rescue in 3 s");
  expect(
    evaReserves({ oxygenLitres: 29, powerJ: 62500, propellantKg: 0 }),
  ).toEqual({
    oxygenLitres: { current: 29, max: 100 },
    batteryKJ: { current: 62.5, max: 180 },
    propellantKg: { current: 0, max: 10 },
  });
});

it("labels only a visible exterior hatch in the player's reference frame, including foreign rotating ships", () => {
  const target = { ...ship, shipId: "target", x: 109, heading: -1.1 };
  const [x, y] = shipToWorld(target, lock.outside);
  const descriptions = [
    {
      shipId: "target",
      publishedExteriorAssetId: "prefab:" + wren.id,
      appearanceRevision: BigInt(wren.revision),
    },
  ];
  const row: ShipLogicRow = {
    shipId: "target",
    kind: "door",
    deviceId: "door-outer",
    open: false,
    state: "locked",
    light: "off",
    pressedMicros: 0n,
    endsMicros: 0n,
  };
  const input = {
    body: body({ x, y }),
    reference: ship,
    motions: [target],
    descriptions,
    rows: [row],
  };
  const markers = exteriorHatches(input);
  expect(markers).toHaveLength(1);
  const marker = markers[0];
  expect(marker.status).toBe("Locked");
  const projected = shipToWorld(ship, [marker.x, marker.y]);
  const world = shipToWorld(target, lock.hatch);
  expect(projected[0]).toBeCloseTo(world[0]);
  expect(projected[1]).toBeCloseTo(world[1]);
  expect(Math.hypot(marker.nx, marker.ny)).toBeCloseTo(1);
  expect(exteriorHatches({ ...input, body: undefined })).toEqual([]);
  const home = { ...input, reference: { ...target, id: target.shipId } };
  expect(exteriorHatches(home)).toHaveLength(1);
  expect(exteriorHatches({ ...home, body: undefined })).toEqual([]);
  expect(exteriorHatches({ ...input, rows: [] })).toEqual([]);
  expect(
    exteriorHatches({ ...input, rows: [{ ...row, deviceId: "door-inner" }] }),
  ).toEqual([]);
  expect(exteriorHatches({ ...input, body: body({ x: x + 200, y }) })).toEqual(
    [],
  );
  expect(
    doorReadings([{ ...row, state: "closed" }], "target", logic).get(lock.id),
  ).toBe("Closed · Unlocked");
  expect(
    doorReadings(
      [{ ...row, open: true, state: "open", light: "field" }],
      "target",
      logic,
    ).get(lock.id),
  ).toBe("Open · Field active");
});

describe("contextual airlock readings", () => {
  const [localX, localY] = logic.panels.find(
    (p) => p.deviceId === "btn-lock-in",
  )!.front;
  const actor = { id: "cap", connected: true, shipId: ship.id, localX, localY };
  const visit = {
    characterId: actor.id,
    instanceId: actor.shipId,
    deckId: "deck",
  };
  const controller: ShipLogicRow = {
    shipId: ship.id,
    deviceId: "lock",
    kind: "airlock-controller",
    state: "depressurising",
    light: "amber",
    open: false,
    endsMicros: 3000000n,
    pressedMicros: 0n,
  };
  const hold = {
    shipId: ship.id,
    compartmentId: "hold",
    pressureKpa: 25.1,
    breathable: false,
    updatedMicros: 1n,
  };
  const input = {
    actor,
    visit,
    logic,
    action: undefined,
    rows: [{ ...controller, shipId: "other", state: "vacuum" }, controller],
    atmosphere: [
      { ...hold, shipId: "other", pressureKpa: 99 },
      { ...hold, compartmentId: "hall", pressureKpa: 98 },
      hold,
    ],
    native: [],
  };
  it("follows the chamber and its hall button, matching both ship and room", () => {
    expect(airlockReadout(input)).toMatchObject({
      phase: "Depressurising",
      cycle: { endsMicros: 3000000n, cycleMicros: 3000000 },
      pressureKpa: 25.1,
      unsafe: true,
    });
    const hall = logic.panels.find((p) => p.deviceId === "btn-hall")!.front;
    const outside = {
      ...input,
      actor: { ...actor, localX: hall[0], localY: hall[1] },
    };
    expect(airlockReadout(outside)).toBeUndefined();
    const action = logicButtonAction({ shipId: ship.id, logic, aboard: hall });
    expect(airlockReadout({ ...outside, action })).toMatchObject({
      pressureKpa: 25.1,
    });
    expect(
      airlockReadout({
        ...input,
        atmosphere: [{ ...hold, updatedMicros: 0n }],
      }),
    ).not.toHaveProperty("pressureKpa");
  });
  it("never carries over lost access, old readings or a stale timer", () => {
    expect(airlockReadout({ ...input, visit: undefined })).toBeUndefined();
    expect(
      airlockReadout({ ...input, actor: { ...actor, connected: false } }),
    ).toBeUndefined();
    expect(airlockReadout({ ...input, body: body() })).toBeUndefined();
    expect(airlockReadout({ ...input, rows: [] })).toBeUndefined();
    expect(
      airlockReadout({
        ...input,
        atmosphere: [],
        rows: [{ ...controller, state: "vacuum" }],
      }),
    ).toEqual({ phase: "Vacuum", warning: true });
    // Never pair a stale sea-level reading with Vacuum, or near-vacuum with Pressurised.
    expect(
      airlockReadout({
        ...input,
        atmosphere: [{ ...hold, pressureKpa: 101.3 }],
        rows: [{ ...controller, state: "vacuum" }],
      }),
    ).toEqual({ phase: "Vacuum", warning: true, readingNote: "Reading late" });
    // The hatch stands open, and the field in it keeps the air of the chamber.
    const outerId = logic.graph.wires.get(`${controller.deviceId}.outer`)![0]!
      .device;
    expect(
      airlockReadout({
        ...input,
        atmosphere: [{ ...hold, pressureKpa: 101.3, breathable: true }],
        rows: [
          { ...controller, state: "vacuum" },
          {
            ...{ ...controller, deviceId: outerId, kind: "door", state: "" },
            ...{ open: true, light: "field" },
          },
        ],
      }),
    ).toEqual({
      ...{ phase: "Field holds the air", warning: true },
      ...{ pressureKpa: 101.3, unsafe: false },
    });
    expect(
      airlockReadout({
        ...input,
        atmosphere: [{ ...hold, pressureKpa: 0 }],
        rows: [{ ...controller, state: "pressurised" }],
      }),
    ).toEqual({ phase: "Pressurised", readingNote: "Reading late" });
    // Air nobody has disturbed is at rest, not without a reading.
    expect(
      airlockReadout({
        ...input,
        atmosphere: [
          { ...hold, pressureKpa: 101.3, breathable: true, updatedMicros: 0n },
        ],
        rows: [{ ...controller, state: "pressurised" }],
      }),
    ).toMatchObject({ phase: "Pressurised", pressureKpa: 101.3 });
    // The hatch field keeps the air in while the hatch stands open.
    expect(
      airlockReadout({
        ...input,
        atmosphere: [{ ...hold, pressureKpa: 101.3, breathable: true }],
        rows: [
          { ...controller, state: "vacuum" },
          {
            ...controller,
            deviceId: "door-outer",
            kind: "door",
            state: "open",
            open: true,
          },
        ],
      }),
    ).toMatchObject({ phase: "Outer hatch open", pressureKpa: 101.3 });
    expect(
      airlockReadout({
        ...input,
        rows: [{ ...controller, state: "pressurising", endsMicros: 0n }],
      }),
    ).toMatchObject({ phase: "Pressurising", cycle: { endsMicros: 0n } });
  });
  it("uses only the target's public panel and hatch during EVA", () => {
    const outside = logic.panels.find(
      (p) => p.deviceId === "btn-lock-out",
    )!.front;
    const action = logicButtonAction({ shipId: "other", logic, outside });
    const panel = {
      ...controller,
      shipId: "other",
      deviceId: action!.deviceId,
      kind: "button",
    };
    const exposed = {
      ...input,
      logic: null,
      action,
      body: body({ anchorShipId: "other" }),
      atmosphere: [hold],
      rows: [...input.rows, panel],
    };
    expect(airlockReadout(exposed)).toEqual({
      phase: "Cycling",
      warning: true,
    });
    expect(
      airlockReadout({
        ...exposed,
        rows: [
          { ...panel, light: "red" },
          { ...panel, deviceId: "door-outer", kind: "door", open: true },
        ],
      }),
    ).toEqual({ phase: "Outer hatch open" });
    expect(airlockReadout({ ...exposed, rows: input.rows })).toBeUndefined();
    expect(airlockReadout({ ...exposed, body: body() })).toBeUndefined();
  });
  it("native locks require the same deck and service context and do not fabricate cycle timing", () => {
    const lock = {
      id: ship.id,
      deckId: "deck",
      chamberPressurePa: 12345,
      innerFraction: 0,
      outerFraction: 0.2,
      innerCanService: false,
      outerCanService: true,
      manualServiceActive: false,
    };
    const native = { ...input, logic: null, native: [lock] };
    expect(airlockReadout(native)).toEqual({
      phase: "Outer door · 20%",
      pressureKpa: 12.345,
    });
    expect(
      airlockReadout({ ...native, native: [{ ...lock, deckId: "other" }] }),
    ).toBeUndefined();
    expect(
      airlockReadout({
        ...native,
        native: [{ ...lock, outerCanService: false }],
      }),
    ).toBeUndefined();
  });
});

it("rotates EVA intent into the active anchor without rotating the camera frame", () => {
  const ship = { id: "home", heading: 1 };
  const row = {
    phase: "local",
    anchorShipId: "other",
    heading: 1.45,
    localHeading: -0.25,
  };
  const remote = evaControlFrame(row, ship);
  expect(remote.heading).toBe(-0.25);
  expect(remote.pointerOffset).toBeCloseTo(-0.7);
  expect(
    evaControlFrame({ ...row, anchorShipId: "home" }, ship).pointerOffset,
  ).toBe(0);
  expect(evaControlFrame({ ...row, phase: "free" }, ship)).toEqual({
    heading: 1.45,
    pointerOffset: 1,
  });
});

it("names what is wrong with the suit, and tells an open visor from a missing piece", () => {
  const worn = ["helmet", "chest", "legs", "gloves", "boots", "back"].map(
    (slot) => ({ slot, id: `crew-marine-${slot}` }),
  );
  const without = (...slots: string[]) =>
    worn.filter((i) => !slots.includes(i.slot));
  const suit = {
    helmetSealed: false,
    sealIntegrity: 1,
    oxygenLitres: 100,
    powerJ: 180000,
    exposureDueMicros: 0n,
  };
  const sealed = { ...suit, helmetSealed: true };
  expect(suitWarning(suit, false, worn)).toEqual({
    danger: false,
    reason: "Visor open",
    due: 0n,
    note: true,
  });
  // No visor, nothing open.
  expect(suitWarning(suit, false, without("helmet"))).toBeUndefined();
  expect(suitWarning(sealed, false, worn)).toBeUndefined();
  expect(suitWarning(sealed, true, worn)).toBeUndefined();
  expect(
    suitWarning({ ...sealed, exposureDueMicros: 51n }, false, without("back")),
  ).toMatchObject({ danger: true, due: 51n, reason: "Missing EVA jetpack" });
  expect(suitWarning(sealed, true, without("gloves", "back"))?.reason).toBe(
    "Missing sealed gloves +1",
  );
  expect(suitWarning({ ...sealed, sealIntegrity: 0 }, true, worn)?.reason).toBe(
    "Seal damaged",
  );
  // The server shut the visor: say so, and still say what is missing.
  expect(suitWarning(sealed, false, worn, true)).toMatchObject({
    note: true,
    reason: "No air · Visor closed by itself",
  });
  expect(suitWarning(sealed, true, without("back"), true)).toMatchObject({
    danger: true,
    reason: "Visor closed · Missing EVA jetpack",
  });
});

it("knows that Deep Breath doubles the breath", () => {
  expect([[], ["patch-up"], ["deep-breath"]].map(breathSeconds)).toEqual([
    5, 5, 10,
  ]);
});

it("tells the server's closing of the visor from the player's own command", () => {
  const open = { characterId: "a", helmetSealed: false, revision: 4n };
  const shut = { ...open, helmetSealed: true };
  expect(visorClosedItself(open, shut)).toBe(true);
  expect(visorClosedItself(open, { ...shut, revision: 5n })).toBe(false);
  expect(visorClosedItself(open, { ...shut, characterId: "b" })).toBe(false);
  expect(visorClosedItself(shut, shut)).toBe(false);
  expect(visorClosedItself(undefined, shut)).toBe(false);
});

it("keeps the fitted exterior separate from the stock ship when reaching for a hull", () => {
  const doc = prefabById("fed.l.bastion-plan")!;
  const engine = doc.mounts.find(
    (m) =>
      m.attach === "face" &&
      m.normal === "aft" &&
      catalog.get(m.component)?.category === "propulsion",
  )!;
  const read = (suffix = "") =>
    publishedExteriorModels(`prefab:${doc.id}${suffix}`, BigInt(doc.revision))!
      .eva.engines!.length;
  const base = read();
  expect(read(`;${engine.id}=-`)).toBe(base - 1);
  expect(read()).toBe(base);
});
