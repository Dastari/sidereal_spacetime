/**
 * Review page for who watches on a station (#728): the game's own renderer on
 * Keystone with made-up drones and notices. No server and no sign-in.
 *   window.__sight.look({ at, deck, zoom, drones, crouched, notice, toward })
 * `follow`, `armed`, `point` and `since` show a camera that turns after the
 * player, is aimed at, and breaks (#949).
 */
let clock = 1000,
  wall = 1_800_000_000_000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
Date.now = () => wall;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  for (const run of waiting.splice(0)) run(clock);
}
const realWait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Look {
  at: [number, number];
  deck?: number;
  /** 1 is the view a station opens with. */
  zoom?: number;
  drones?: { x: number; y: number; yaw: number; id?: string }[];
  crouched?: boolean;
  /** Who notices, how far that is, and whether they are sure. */
  notice?: { by: string; level: number; alerted?: boolean; seen?: boolean };
  /** Turn this camera so that it looks at the player as well as it can. */
  toward?: string;
  broken?: string[];
  /** This camera has followed the player for so many milliseconds. */
  follow?: { by: string; ms: number };
  /** The cursor is on this camera; with a weapon up when `armed`. */
  point?: string;
  armed?: boolean;
  /** What is broken broke this many milliseconds ago, in view. */
  since?: number;
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { CanvasUI } = await import("../../packages/canvas-ui/src/toolkit");
  const { sceneSurface } =
    await import("../../packages/canvas-ui/src/scene-surface");
  const { drawNoticeMeter } =
    await import("../../packages/canvas-ui/src/notice-meter");
  const { drawText } =
    await import("../../packages/canvas-ui/src/kit/display/text");
  const { characterEquipmentFromInventory, inventoryDefinition } =
    await import("@sidereal/content/inventory");
  const { SceneInstrumentation } =
    await import("@babylonjs/core/Instrumentation/sceneInstrumentation");
  const { KEYSTONE_PLAN } = await import("@sidereal/content/station-plan");
  const { stationDeckId, stationStructure } =
    await import("@sidereal/sim/station-structure");
  const { drawActionTip } =
    await import("../../packages/canvas-ui/src/kit/overlays/action-tip");
  const { stationThingText } = await import("@sidereal/content/station-things");
  const { Vector3, Matrix } = await import("@babylonjs/core/Maths/math.vector");
  const { CAMERA_LENS_M, cameraEyes, cameraHead, cameraInRay } =
    await import("@sidereal/sim/station-cameras");
  const { angleApart, cameraYaw } = await import("@sidereal/sim/watch-sight");
  type State = import("@sidereal/render").SceneState;
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px`;
  const pump = setInterval(() => tick(16), 4);
  const id = "sight-review",
    station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    eyes = cameraEyes(station);
  let ui: InstanceType<typeof CanvasUI> | undefined,
    counts: InstanceType<typeof SceneInstrumentation> | undefined,
    zooming = false,
    pointing = false,
    armed = false,
    stage: import("@babylonjs/core/scene").Scene | undefined,
    zoom = 1,
    failed = "";
  const world = await createWorld(canvas, () => {}, {
    station: {
      id,
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
    },
    blocksCameraInput: () => !zooming && !pointing,
    blocksObjectSelection: () => pointing && armed,
    onLoadError: (m) => (failed = m),
    onScene: (scene) => {
      stage = scene;
      ui = new CanvasUI(canvas, sceneSurface(scene));
      counts = new SceneInstrumentation(scene);
    },
  });
  if (failed) throw Error(failed);
  ui!.draw = () => {
    // A window with nothing in it keeps its last picture.
    drawText(ui!, "Test page", 12, ui!.height - 24, { size: 13 });
    const eye = armed ? undefined : world.cameraPointed(),
      anchor = eye && world.objectOnScreen(eye).object;
    if (anchor)
      drawActionTip(ui!, "tip", {
        anchor,
        name: stationThingText("camera", "security")!.name,
        rows: [],
        named: true,
        choose: () => {},
      });
    const noticed = world.noticed();
    if (noticed)
      drawNoticeMeter(
        ui!,
        { x: ui!.width / 2 - 118, y: ui!.height * 0.2, w: 236, h: 40 },
        noticed,
      );
  };
  function zoomTo(goal: number) {
    zooming = true;
    for (let left = Math.log(goal / zoom) * 1000; Math.abs(left) > 1;) {
      const deltaY = Math.max(-300, Math.min(300, left));
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY }));
      left -= deltaY;
    }
    zoom = goal;
    zooming = false;
  }
  const look = async (l: Look, ms = 1500, frames = 12) => {
    const deck = l.deck ?? 2,
      eye = l.toward && eyes.get(l.toward);
    if (eye) {
      const to = Math.atan2(l.at[0] - eye.x, l.at[1] - eye.y);
      let best = 9;
      for (let t = 0; t < eye.periodMs; t += 50) {
        const off = angleApart(cameraYaw(eye, 1_800_000_000_000 + t), to);
        if (off < best) [best, wall] = [off, 1_800_000_000_000 + t];
      }
    }
    zoomTo(l.zoom ?? 1);
    const state = {
      heading: 0,
      x: 0,
      y: 0,
      localX: l.at[0],
      localY: l.at[1],
      interior: true,
      inspect: false,
      grid: false,
      constructionDeckId: stationDeckId(id, deck),
      constructionSupportElevation: station.decks.get(deck)!.elevationM,
      selfCharacterId: "me",
      ...(l.armed && {
        heldItem: "compact-carbine",
        combat: { active: true, drawn: true, angle: 0, range: 60 },
      }),
      crewAppearance: {
        bodyType: "male",
        weapon: "none",
        equippedComponents: characterEquipmentFromInventory(
          ["chest", "legs", "boots", "gloves", "belt"].map((part) => {
            const definitionId = `crew-marine-${part}`;
            return {
              definitionId,
              equipmentSlot: inventoryDefinition(definitionId)?.equipSlot,
            };
          }) as never,
        ),
      },
      drones: (l.drones ?? []).map((d, i) => ({
        id: `w${i}`,
        droneType: "trooper",
        deck,
        aim: d.yaw,
        ducked: false,
        intent: "calm",
        health: 100,
        maxHealth: 100,
        guard: 1,
        shotSequence: 0,
        hitSequence: 0,
        raysJson: "[]",
        paint: "security",
        signal: "patrol",
        ...d,
      })),
      watch: {
        conduct: { crouched: l.crouched },
        broken: l.since === undefined ? (l.broken ?? []) : [],
        watching: l.follow
          ? [
              {
                cameraId: l.follow.by,
                characterId: "me",
                fromYaw: cameraHead(eyes.get(l.follow.by)!, wall),
                goalYaw: 0,
                atMs: wall - l.follow.ms,
                seen: true,
              },
            ]
          : [],
        notices: l.notice
          ? [
              {
                id: "n",
                group: "security",
                level: l.notice.level,
                rate: 0,
                atMs: wall,
                seen: l.notice.seen ?? true,
                alerted: !!l.notice.alerted,
                watcherId: l.notice.by,
                watcherKind: eyes.has(l.notice.by) ? "camera" : "patrol",
              },
            ]
          : [],
      },
    } as unknown as State;
    world.update(state);
    pointing = armed = false;
    const spot = l.point && eyes.get(l.point),
      point = () => {
        if (!spot) return undefined;
        pointing = true;
        armed = !!l.armed;
        const p = Vector3.Project(
          new Vector3(
            spot.x,
            station.decks.get(deck)!.elevationM + CAMERA_LENS_M,
            -spot.y,
          ),
          Matrix.IdentityReadOnly,
          stage!.getTransformMatrix(),
          stage!.activeCamera!.viewport.toGlobal(canvas.width, canvas.height),
        );
        // Nothing was drawn yet.
        if (!Number.isFinite(p.x + p.y)) return undefined;
        canvas.dispatchEvent(
          new PointerEvent("pointermove", { clientX: p.x, clientY: p.y }),
        );
        world.setAimPointer(p.x, p.y);
        return p;
      };
    let shown = 0;
    for (const from = realNow(); shown < frames || realNow() - from < ms;) {
      ui!.invalidate();
      point();
      tick(33);
      shown++;
      await realWait(5);
    }
    if (l.since !== undefined) {
      world.update({
        ...state,
        watch: { ...state.watch!, broken: l.broken ?? [], watching: [] },
      } as State);
      for (let t = 0; t < l.since; t += 20) {
        ui!.invalidate();
        tick(20);
        await realWait(2);
      }
    }
    // What the server would make of a shot from here at what the cursor is on.
    const aim = spot && world.deckAim(),
      hit =
        aim &&
        cameraInRay(
          station,
          deck,
          l.at,
          aim.aimAngle,
          aim.aimDistance,
          (aim.aimHeight - 1.3) / aim.aimDistance,
        );
    return {
      draws: counts!.drawCallsCounter.current,
      zoom,
      aim,
      hits: hit?.camera.id,
      named: world.cameraPointed()?.id,
    };
  };
  clearInterval(pump);
  Object.assign(window, { __sight: { look, scene: stage }, __ready: true });
}
/** The page's own clocks stand still, so this one asks the browser. */
const realNow = () => new Event("tick").timeStamp;
main().catch((e) => {
  console.error(e);
  Object.assign(window, { __error: String(e?.stack ?? e) });
});
