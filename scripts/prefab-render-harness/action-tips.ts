/**
 * Review page for the actions beside an object (#864): the game's own renderer
 * on Keystone, or in or outside a ship (`?ship=<prefab>`), with the tooltip of
 * the canvas kit. The list comes from the shared rule. No server, no sign-in.
 *   window.__tips.show({ ... }) draws one picture and returns where things are.
 */
import type { SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import type { ActionVerb, BodyPose } from "@sidereal/sim/object-actions";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow-condensed/600.css";

const q = new URLSearchParams(location.search);
let clock = 1000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  for (const run of waiting.splice(0)) run(clock);
}
const realNow = () => new Event("tick").timeStamp;

type Box = [
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
];
interface Shown {
  /** Where the character stands, and from where it came (to face that way). */
  at?: [number, number];
  from?: [number, number];
  deck?: number;
  /** Instead: at the button of the crew hatch, outside the hull. */
  hatch?: boolean;
  /** Seat it sits or lies on instead. */
  seat?: string;
  pose?: BodyPose;
  /** View: 1 is what the game opens with, smaller is closer. */
  zoom?: number;
  selected?: string;
  /** Worn in place of the marine outfit: inventory definition ids. */
  wear?: string[];
  hand?: string;
  /** Gear on the floor: definition id and place. */
  ground?: [id: string, x: number, y: number][];
  /** Also time this many frames. */
  frames?: number;
  tips: {
    name: string;
    /** In the frame of the station or the ship, height from the floor.
     * Without one it is the hatch button. */
    box?: Box;
    accent?: string;
    /** Nobody asked for it: only what the key does. */
    brief?: boolean;
    offers: {
      label: string;
      verb: ActionVerb;
      /** Without one: as far as it is to the box. */
      distanceM?: number;
      reachM: number;
      blocked?: boolean;
      refusal?: string;
      outside?: boolean;
      clickOnly?: boolean;
    }[];
  }[];
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { CanvasUI } = await import("../../packages/canvas-ui/src/toolkit");
  const { sceneSurface } =
    await import("../../packages/canvas-ui/src/scene-surface");
  const { drawActionTip } =
    await import("../../packages/canvas-ui/src/kit/overlays/action-tip");
  const { objectActions, withStandUp } =
    await import("@sidereal/sim/object-actions");
  const { wornColours } =
    await import("../../packages/render/src/crew/appearance");
  const { stationSeatPresentation, prefabSeatPresentation } =
    await import("@sidereal/render/crew/seat-presentation");
  const { characterEquipmentFromInventory, inventoryDefinition } =
    await import("@sidereal/content/inventory");
  const { KEYSTONE_PLAN } = await import("@sidereal/content/station-plan");
  const { stationDeckId, stationStructure } =
    await import("@sidereal/sim/station-structure");
  const { stationSeat } = await import("@sidereal/sim/station-seats");
  const { prefabSeats } = await import("@sidereal/sim/prefab-seats");
  const { prefabConstructionDocument } =
    await import("@sidereal/sim/prefab-construction");
  const { shipLogicModel } = await import("@sidereal/sim/ship-logic-model");
  const { prefabById } = await import("@sidereal/content/prefabs");
  const { defaultPrefabComponentCatalog } =
    await import("@sidereal/content/ship-prefab-catalog");
  const { Vector3, Matrix } = await import("@babylonjs/core/Maths/math.vector");
  const { Viewport } = await import("@babylonjs/core/Maths/math.viewport");

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px`;
  const pump = setInterval(() => tick(16), 4);

  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    catalog = defaultPrefabComponentCatalog(),
    prefab = q.get("ship"),
    doc = prefab ? prefabById(prefab) : undefined,
    space = q.has("space"),
    built = doc && prefabConstructionDocument(doc, catalog),
    shipId = built?.layout.id ?? "";
  if (prefab && !doc) throw Error(`no ship ${prefab}`);
  const snapshot = built && {
    epoch: 1,
    shipMotion: [{ shipId }],
    shipDescription: [
      {
        shipId,
        publishedExteriorAssetId: "prefab:" + doc!.id,
        appearanceRevision: BigInt(doc!.revision),
      },
    ],
  };

  let ui: InstanceType<typeof CanvasUI> | undefined,
    scene: Scene | undefined,
    zooming = false,
    zoomed = 1,
    failed = "",
    now: Shown | undefined,
    body = { x: 0, y: 0, floor: 0 },
    drawn: unknown[] = [];
  const world = await createWorld(canvas, () => {}, {
    ...(built
      ? {
          construction: {
            instanceId: shipId,
            documentJson: JSON.stringify(built),
            deckId: "deck-0",
            visitId: "review",
            furnishingsJson: "{}",
            furnishingRevision: 1n,
          },
          ownedVesselId: shipId,
          ...(space && {
            sharedWorld: {
              bodies: () => undefined,
              ships: {
                localShipId: () => shipId,
                warmShipId: () => shipId,
                store: {
                  getSnapshot: () => snapshot,
                  subscribeTable: () => () => {},
                  sampleShip: () => ({ x: 0, y: 0, heading: 0 }),
                } as never,
              },
            },
          }),
        }
      : {
          station: {
            id: "review",
            planId: KEYSTONE_PLAN.id,
            planRevision: KEYSTONE_PLAN.revision,
          },
        }),
    blocksCameraInput: () => !zooming,
    onLoadError: (m) => (failed = m),
    onScene: (s) => {
      scene = s;
      ui = new CanvasUI(canvas, sceneSurface(s));
    },
  });
  if (failed) throw Error(failed);

  const button =
    doc &&
    shipLogicModel(doc, catalog)?.panels.find(
      (p) => p.side === "exterior" && p.deviceId.startsWith("personnel"),
    );
  const buttonBox = (): Box => {
    const [x, y] = button!.surface;
    return [x - 0.15, y - 0.15, 1.1, x + 0.15, y + 0.15, 1.4];
  };

  /** The box on the screen: local (x, y) is (x, up, -y) in the scene. */
  function onScreen([x0, y0, z0, x1, y1, z1]: Box, floor: number) {
    const camera = scene!.activeCamera!,
      view = new Viewport(0, 0, ui!.width, ui!.height),
      matrix = camera.getViewMatrix().multiply(camera.getProjectionMatrix());
    let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const x of [x0, x1])
      for (const y of [y0, y1])
        for (const z of [z0, z1]) {
          const p = Vector3.Project(
            new Vector3(x, floor + z, -y),
            Matrix.IdentityReadOnly,
            matrix,
            view,
          );
          [l, t] = [Math.min(l, p.x), Math.min(t, p.y)];
          [r, b] = [Math.max(r, p.x), Math.max(b, p.y)];
        }
    return { x: l, y: t, w: r - l, h: b - t };
  }
  ui!.draw = () => {
    drawn = [];
    if (!now) return;
    const { x, y, floor } = body,
      lies = now.pose === "lying",
      self = onScreen(
        lies
          ? [x - 0.9, y - 0.9, 0.3, x + 0.9, y + 0.9, 0.9]
          : [x - 0.3, y - 0.3, 0, x + 0.3, y + 0.3, now.seat ? 1.4 : 1.8],
        floor,
      ),
      actor = {
        pose: now.pose ?? (space ? "space" : now.seat ? "seated" : "standing"),
      } as const,
      taken = [self];
    for (const [i, tip] of now.tips.entries()) {
      const box = tip.box ?? buttonBox(),
        away = Math.hypot(
          Math.max(box[0] - x, 0, x - box[3]),
          Math.max(box[1] - y, 0, y - box[4]),
        ),
        offers = tip.offers.map((o, n) => ({
          distanceM: away,
          ...o,
          id: `a${n}`,
        })),
        rows = objectActions(
          tip.brief ? offers : withStandUp(offers, actor),
          actor,
        ),
        anchor = onScreen(box, floor),
        rect = drawActionTip(ui!, `tip${i}`, {
          anchor,
          name: tip.name,
          rows,
          brief: tip.brief,
          accent: tip.accent,
          avoid: taken,
          choose: () => {},
        });
      if (rect) taken.push(rect);
      drawn.push({ name: tip.name, away, anchor, rect, self, rows });
    }
  };

  function zoomTo(part: number) {
    zooming = true;
    for (let left = Math.log(part / zoomed) * 1000; Math.abs(left) > 1;) {
      const deltaY = Math.max(-300, Math.min(300, left));
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY }));
      left -= deltaY;
    }
    zoomed = part;
    zooming = false;
  }
  function seatOf(id: string) {
    if (!doc) {
      const seat = stationSeat(station, id);
      if (!seat) throw Error(`no seat ${id}`);
      return {
        x: seat.x,
        y: seat.y,
        deck: seat.deck,
        shown: stationSeatPresentation(station, seat.deck, seat.x, seat.y)!,
      };
    }
    const seats = prefabSeats(doc, catalog),
      seat = seats.find((s) => s.placementId === id);
    if (!seat) throw Error(`${id}? ${seats.map((s) => s.placementId)}`);
    return {
      x: seat.seatX,
      y: seat.seatY,
      deck: 0,
      shown: prefabSeatPresentation({ doc, catalog }, seat.seatX, seat.seatY)!,
    };
  }
  const marine = ["chest", "legs", "boots", "gloves", "belt"].map(
    (part) => `crew-marine-${part}`,
  );
  /** Dressed as the client does it. */
  const dressed = (ids: string[]) => {
    const items = ids.map((definitionId) => ({
      definitionId,
      equipmentSlot: inventoryDefinition(definitionId)?.equipSlot ?? "",
    }));
    return {
      ...wornColours({}, items),
      equippedComponents: characterEquipmentFromInventory(items),
    };
  };
  /** Medians for one frame: script only, and drawn to the end; and its draw calls. */
  function timed(frames: number) {
    const gl = canvas.getContext("webgl2"),
      engine = scene!.getEngine() as unknown as {
        _drawCalls: { current: number };
      },
      script: number[] = [],
      whole: number[] = [],
      before = engine._drawCalls.current;
    for (let i = 0; i < frames; i++) {
      const start = realNow();
      tick(16);
      script.push(realNow() - start);
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      whole.push(realNow() - start);
    }
    const middle = (all: number[]) => all.sort((a, b) => a - b)[frames >> 1]!;
    return {
      draws: (engine._drawCalls.current - before) / frames,
      scriptMs: middle(script),
      wholeMs: middle(whole),
    };
  }
  const FLOOR = 0.1875;
  let left = false;
  async function show(next: Shown, ms = 2500) {
    const seat = next.seat ? seatOf(next.seat) : undefined,
      deck = next.deck ?? seat?.deck ?? 2,
      [x, y] = seat
        ? [seat.x, seat.y]
        : next.hatch
          ? [
              button!.surface[0] + button!.normal[0] * 1.05,
              button!.surface[1] + button!.normal[1] * 1.05,
            ]
          : next.at!,
      floor = doc ? FLOOR : station.decks.get(deck)!.elevationM;
    body = { x, y, floor: space ? 0 : floor };
    now = next;
    if (space && !left) {
      await world.setVessel({ ownedVesselId: shipId, evaReturnShipId: shipId });
      left = true;
    }
    const held = next.hand ? inventoryDefinition(next.hand) : undefined;
    const state = (x: number, y: number): SceneState => ({
      heading: 0,
      x: 0,
      y: 0,
      localX: x,
      localY: y,
      interior: !space,
      inspect: false,
      grid: false,
      sprinting: false,
      seated: !!seat,
      seatFacing: seat?.shown.facing,
      seatContact: seat?.shown,
      crouched: next.pose === "crouched",
      selfCharacterId: "self",
      heldItem: held?.crewItemId ?? null,
      groundItems: next.ground?.map(([definitionId, x, y], i) => ({
        id: `g${i}`,
        definitionId,
        localX: x,
        localY: y,
        elevationM: floor,
        reachable: false,
      })),
      selectedObject: next.selected,
      crewAppearance: {
        bodyType: "male",
        weapon: held?.pose ?? "none",
        ...dressed(next.wear ?? marine),
      } as never,
      ...(space
        ? {
            constructionDeckId: undefined,
            eva: {
              phase: "free",
              localHeading: next.hatch
                ? Math.atan2(button!.normal[0], -button!.normal[1])
                : 0,
              elevation: FLOOR,
              forward: 0,
              strafe: 0,
              turn: 0,
              walking: false,
              cycling: false,
            },
          }
        : {
            constructionDeckId: doc ? "deck-0" : stationDeckId("review", deck),
            constructionSupportElevation: floor,
            ...(doc && {
              furnishings: { instanceId: shipId, revision: 1n, json: "{}" },
            }),
          }),
    });
    const from = next.from ?? [x, y];
    world.update(state(from[0]!, from[1]!));
    // The wheel belongs to the view on the screen, so that comes first.
    tick(50);
    zoomTo(next.zoom ?? 1);
    const settle = async (forMs: number, frames: number) => {
      const start = realNow();
      for (let n = 0; n < frames || realNow() - start < forMs; n++) {
        ui!.invalidate();
        tick(50);
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    await settle(ms, 4);
    // The last step, so that the character looks where it went.
    for (let i = 1; i <= 5; i++) {
      const k = i / 5;
      world.update(
        state(from[0]! + (x - from[0]!) * k, from[1]! + (y - from[1]!) * k),
      );
      tick(60);
    }
    await settle(0, 16);
    // In one go with the frame, or the picture is empty.
    ui!.invalidate();
    tick(33);
    const picture = canvas.toDataURL("image/png");
    return { picture, drawn, time: next.frames && timed(next.frames) };
  }
  clearInterval(pump);
  Object.assign(window, { __tips: { show }, __ready: true });
}
main().catch((e) => {
  console.error(e);
  Object.assign(window, { __error: String(e?.stack ?? e) });
});
