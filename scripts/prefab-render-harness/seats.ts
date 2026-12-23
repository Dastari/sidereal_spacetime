/**
 * Sitting and lying on the real furniture, in the game's own renderer: a seat of Keystone Point by
 * its id, or a seat of a ship (`?ship=<prefab>`). No database and no sign-in; time runs evenly.
 * Driven by weapon-feel-capture.mjs --page seats through window.__feel.
 */
import type { SceneState } from "@sidereal/render";
import type { SeatPresentation } from "@sidereal/render/crew/seat-presentation";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";

const q = new URLSearchParams(location.search);
let clock = 1000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  for (const run of waiting.splice(0)) run(clock);
}

interface Take {
  /** `<room>/<piece>-<n>/<place>` on the station; `helm`, or the start of a seat id, in a ship. */
  seat: string;
  /** Inventory definitions to wear. */
  equip?: string[];
  /** Other seats with people on them. */
  mates?: { seat: string; equip?: string[] }[];
  zoom?: number;
  /** Look from here instead: angle from the front of the seat, tilt (degrees) and distance. */
  cam?: [number, number, number];
  /** Seconds on the seat. */
  holdS?: number;
}
interface Place {
  x: number;
  y: number;
  deck: number;
  shown: SeatPresentation;
  exit: { x: number; y: number };
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { stationSeatPresentation, prefabSeatPresentation } =
    await import("@sidereal/render/crew/seat-presentation");
  const { characterEquipmentFromInventory, INVENTORY_DEFINITIONS } =
    await import("@sidereal/content/inventory");
  const { KEYSTONE_PLAN } = await import("@sidereal/content/station-plan");
  const { stationDeckId, stationStructure } =
    await import("@sidereal/sim/station-structure");
  const { stationSeat, stationSeatExits } =
    await import("@sidereal/sim/station-seats");
  const { prefabBedSeats, prefabSofaSeats } =
    await import("@sidereal/sim/prefab-seats");
  const { prefabFlightModel } = await import("@sidereal/sim/prefab-flight");
  const { prefabConstructionDocument } =
    await import("@sidereal/sim/prefab-construction");
  const { prefabById } = await import("@sidereal/content/prefabs");
  const { defaultPrefabComponentCatalog } =
    await import("@sidereal/content/ship-prefab-catalog");

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = Number(q.get("w") ?? 960);
  canvas.height = Number(q.get("h") ?? 720);
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px;display:block`;
  setInterval(() => running || tick(16), 4);
  let running = false;

  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    ship = q.get("ship"),
    doc = ship ? prefabById(ship)! : undefined,
    catalog = defaultPrefabComponentCatalog();
  const built = doc && prefabConstructionDocument(doc, catalog);

  function place(id: string): Place {
    if (!doc) {
      const seat = stationSeat(station, id);
      if (!seat) throw Error(`no seat ${id}`);
      const { x, y, deck } = seat;
      return {
        x,
        y,
        deck,
        shown: stationSeatPresentation(station, deck, x, y)!,
        exit: stationSeatExits(station, seat)[0]!,
      };
    }
    const seats = [
      ...prefabBedSeats(doc, catalog),
      ...prefabSofaSeats(doc, catalog),
    ];
    let at: [number, number] | undefined;
    if (id === "helm")
      at = prefabFlightModel(doc, catalog).station as [number, number];
    else {
      const seat = seats.find((s) => s.placementId.includes(id));
      if (seat) at = [seat.seatX, seat.seatY];
    }
    if (!at) throw Error(`${id}? ${seats.map((s) => s.placementId).join(" ")}`);
    const shown = prefabSeatPresentation({ doc, catalog }, ...at)!;
    const f = shown.facing;
    return {
      x: at[0],
      y: at[1],
      deck: 0,
      shown,
      // A bed is left over its side, which is the place itself.
      exit: shown.at
        ? {
            x: at[0] + (at[0] - shown.at.x) * 0.9,
            y: at[1] + (at[1] - shown.at.y) * 0.9,
          }
        : { x: at[0] - Math.sin(f) * 0.6, y: at[1] + Math.cos(f) * 0.6 },
    };
  }

  let scene: Scene | undefined,
    zooming = false,
    failed = "";
  const world = await createWorld(canvas, () => {}, {
    ...(built
      ? {
          construction: {
            instanceId: built.layout.id,
            documentJson: JSON.stringify(built),
            deckId: "deck-0",
          },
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
    onScene: (s) => (scene = s),
  });
  if (failed) throw Error(failed);
  let look: { target: Place; cam: [number, number, number] } | undefined;
  scene!.onBeforeRenderObservable.add(() => {
    const camera = scene!.activeCamera as ArcRotateCamera | null;
    if (!look || !camera || !("alpha" in camera)) return;
    const { target, cam } = look,
      f = target.shown.facing;
    // Ahead of the seat is (-sin f, cos f) on the deck and (-sin f, -cos f) in the scene.
    camera.alpha =
      Math.atan2(-Math.cos(f), -Math.sin(f)) + (cam[0] * Math.PI) / 180;
    camera.beta = (cam[1] * Math.PI) / 180;
    camera.radius = cam[2];
    const at = target.shown.at ?? target;
    camera.target.set(at.x, elevation(target) + 0.55, -at.y);
  });
  const elevation = (p: Place) =>
    doc ? 0 : station.decks.get(p.deck)!.elevationM;

  const appearance = (ids: string[]) => {
    const worn = ids.map((id) => {
      const slot = INVENTORY_DEFINITIONS.find((d) => d.id === id)?.equipSlot;
      if (!slot) throw Error(`nothing to wear: ${id}`);
      return { definitionId: id, equipmentSlot: slot };
    });
    return {
      bodyType: "male",
      weapon: "none",
      equippedComponents: characterEquipmentFromInventory(worn as never),
    } as never;
  };

  let zoomed = 1;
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
  function stateOf(
    take: Take,
    here: Place,
    x: number,
    y: number,
    seated: boolean,
  ): SceneState {
    return {
      heading: 0,
      x: 0,
      y: 0,
      localX: x,
      localY: y,
      interior: true,
      inspect: false,
      grid: false,
      sprinting: false,
      seated,
      seatFacing: seated ? here.shown.facing : undefined,
      seatContact: seated ? here.shown : undefined,
      selfCharacterId: "self",
      crewAppearance: appearance(take.equip ?? []),
      heldItem: null,
      constructionDeckId: doc ? "deck-0" : stationDeckId("review", here.deck),
      ...(!doc && { constructionSupportElevation: elevation(here) }),
      crewmates: (take.mates ?? []).map((mate, i) => {
        const p = place(mate.seat);
        return {
          id: `mate-${i}`,
          name: "",
          localX: p.x,
          localY: p.y,
          elevation: elevation(p),
          connected: true,
          sprinting: false,
          seated: true,
          seatFacing: p.shown.facing,
          seatContact: p.shown,
          dead: false,
          aimActive: false,
          aimAngle: 0,
          shotSequence: 0n,
          appearance: appearance(mate.equip ?? []),
          heldItem: null,
        };
      }),
    };
  }
  async function shoot(clip: string, n: number) {
    const blob = await new Promise<Blob>((r) =>
      canvas.toBlob((b) => r(b!), "image/jpeg", 0.92),
    );
    await fetch(`/frame/${clip}/${n}`, { method: "POST", body: blob });
  }
  /** Models, textures and shaders arrive in real time while the clock runs. */
  async function settle(ms: number) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      tick(16);
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  const api = {
    events: [] as unknown[],
    /** Walks up, sits, stays, gets up and walks off. */
    async play(
      clip: string,
      take: Take,
      _mode: string,
      options: { every?: number; settleMs?: number } = {},
    ) {
      const every = options.every ?? 2,
        here = place(take.seat),
        out = here.exit,
        away = Math.hypot(out.x - here.x, out.y - here.y) || 1,
        // The walk starts on the way out of the seat, a little further on.
        far = 0.5,
        start = {
          x: out.x + ((out.x - here.x) / away) * far,
          y: out.y + ((out.y - here.y) / away) * far,
        };
      const walkS = 0.35,
        sitAt = 0.6 + walkS,
        upAt = sitAt + (take.holdS ?? 3),
        endS = upAt + 2.6;
      look = take.cam && { target: here, cam: take.cam };
      zoomTo(take.zoom ?? 1);
      world.update(stateOf(take, here, start.x, start.y, false));
      await settle(options.settleMs ?? 9000);
      running = true;
      let shot = 0;
      for (let t = 0; t < endS; t += every / 60) {
        const seated = t >= sitAt && t < upAt,
          k =
            t < sitAt
              ? Math.min(1, Math.max(0, (t - 0.6) / walkS))
              : 1 - Math.min(1, Math.max(0, (t - upAt - 1.4) / walkS));
        const x = seated ? here.x : start.x + (out.x - start.x) * k,
          y = seated ? here.y : start.y + (out.y - start.y) * k;
        world.update(stateOf(take, here, x, y, seated));
        tick((every / 60) * 1000);
        await shoot(clip, shot++);
      }
      running = false;
      return { frames: shot };
    },
    /** One picture on each seat, after everything has settled. */
    async stills(clip: string, takes: Take[]) {
      for (const [n, take] of takes.entries()) {
        const here = place(take.seat);
        look = take.cam && { target: here, cam: take.cam };
        zoomTo(take.zoom ?? 1);
        world.update(stateOf(take, here, here.x, here.y, true));
        await settle(n ? 4000 : 12000);
        // Drawing may be slow: the body still gets its two seconds to sit down.
        for (let i = 0; i < 50; i++) tick(50);
        await shoot(clip, n);
      }
      return takes.length;
    },
  };
  Object.assign(window, { __feel: api, __ready: true });
}
main().catch((e) => {
  console.error(e);
  Object.assign(window, { __error: String(e?.stack ?? e) });
});
