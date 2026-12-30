import {
  createPlayerControls,
  createGameUI,
  type GameUIState,
} from "@sidereal/canvas-ui";
import { mountCanvasOverlay } from "@sidereal/canvas-ui/canvas-overlay";
import { createDialog, drawText } from "@sidereal/canvas-ui/kit";
import { compiledCruiseSpeed } from "@sidereal/sim/flight-definition";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { brakeStopDistanceM } from "@sidereal/sim/space-brake";
import { readServerAnswer } from "@sidereal/sim/server-answer";
import { practiceRocks } from "./trial-rocks";
import type { SceneState, createWorld } from "@sidereal/render";
import {
  compileDraftFlight,
  targetsAt,
  type DraftFrame,
  type DraftControls,
} from "@sidereal/sim/draft-flight";
import { playerControls } from "../player-input";
import { createCruiseControl } from "../flight-controls";
import { helmLayout } from "../helm-mounts";
import { prefabShipOf } from "../prefab-objects";
import { gameAudio } from "../game-audio";
import { createWorldSound } from "../game-audio-events";
import type { ShipBench } from "./bench";
import type { ShipBuilderCalls } from "./mode";

export type FlightView = Pick<
  Awaited<ReturnType<typeof createWorld>>,
  | "markerBasis"
  | "targetFrames"
  | "spaceAtPointer"
  | "setAimPointer"
  | "fireOverlay"
  | "steerView"
  | "aimTowards"
  | "straightenView"
  | "helmBearing"
>;
const nothing = () => {};
/** The same HUD and input bindings as the game, with only practice actions connected. */
export function trialHelm(
  bench: ShipBench,
  view: FlightView,
  calls: ShipBuilderCalls,
  trialId: string,
  documentJson: string,
  name: string,
  done: (reason: string, frame?: DraftFrame) => void,
  redraw: () => void,
) {
  const ship = prefabShipOf(documentJson)!;
  const { actuators, envelope } = compileDraftFlight(
    ship.doc,
    ship.catalog.revision,
  );
  const mounts = helmLayout(ship)?.() ?? [];
  const overlay = mountCanvasOverlay("Practice flight", bench.ui.canvas);
  const { canvas } = overlay,
    controls = createPlayerControls(playerControls.bindings),
    cruise = createCruiseControl();
  const sound = createWorldSound();
  const shipId = trialId;
  let frame: DraftFrame | undefined,
    stopped = false,
    waiting = false,
    last = performance.now(),
    target = 0,
    mouse = false,
    firePressed = false,
    aiming = false;
  let events: SceneState["mountEvents"] = [];
  const release = () => {
    controls.blur();
    mouse = firePressed = false;
    cruise.cancel();
  };
  const stop = (reason = "Back at the shipyard") => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    release();
    gameAudio.update();
    hud.dispose();
    overlay.dispose();
    void calls.leaveTrial({ trialId }).catch(() => {});
    done(reason, frame);
  };
  const choose = (step: number) => {
    if (!frame) return;
    for (let i = 1; i <= 3; i++) {
      const j = (target + step * i + 3) % 3;
      if (frame.health[j]) {
        target = j;
        aiming = false;
        return;
      }
    }
  };
  const limit = compiledCruiseSpeed(actuators);
  const toggleCruise = () => {
    if (frame && limit > 0) cruise.toggle(trialId, 0, limit);
  };
  const rocks = practiceRocks();
  const state = (): GameUIState => {
    const f = frame,
      m = f?.motion,
      t = targetsAt(f?.elapsed ?? 0)[target];
    return {
      status: "ready",
      error: "",
      modelStatus: "",
      hasActor: true,
      connected: true,
      actorName: "",
      shipName: name,
      seated: true,
      interior: false,
      pending: false,
      destinations: [],
      reducedMotion: bench.ui.reducedMotion(),
      reducedFlash: bench.ui.reducedMotion(),
      x: m?.x,
      y: m?.y,
      heading: m ? (m.heading * 180) / Math.PI : 0,
      speed: m ? Math.hypot(m.vx, m.vy) : 0,
      markerTarget:
        t && f?.health[target]
          ? {
              x: t.x,
              y: t.y,
              key: "space:body:" + t.id,
              vitals: { hull: f.health[target] },
            }
          : undefined,
      shipHud: f
        ? {
            flight: "Core powered",
            cruiseAvailable: limit > 0,
            cruiseActive: cruise.active,
            cruiseSpeed: limit,
            integrity: {
              hp: f.hull,
              maxHp: 100,
              damaged: f.hull < 100 ? 1 : 0,
              count: 1,
            },
            grid: {
              generationW: f.generationKw * 1000,
              demandW: f.powerKw * 1000,
              brownout: f.powerKw > f.generationKw,
            },
            propellant: { remainingL: f.fuel, capacityL: f.capacityL },
            afterburner: {
              active: f.boosting,
              locked: f.locked,
              heat: f.heat,
              brakeMode: f.brakeMode,
            },
            brake:
              f.brakeMode === "brake" || f.brakeMode === "emergency"
                ? {
                    mode: f.brakeMode,
                    stopM: brakeStopDistanceM(
                      f.motion,
                      envelope,
                      f.brakeMode,
                      PREFAB_FLIGHT_PROFILE,
                    ),
                    flipping: f.flipping,
                  }
                : undefined,
            rearm: {
              shipId,
              bank: "guns",
              left: f.rounds,
              spares: 0,
              price: 0,
              quote: 0,
              stationId: "",
              stationName: "",
              credits: 0n,
              canTest: false,
              unlimited: false,
            },
            weapons: {
              selected: "guns",
              guns: { count: f.weapons, shotsLeft: f.rounds },
              missiles: { count: 0 },
            },
          }
        : undefined,
    };
  };
  const hud = createGameUI(canvas, undefined, state(), {
    controls,
    practice: {
      seconds: () => frame?.seconds ?? 0,
      leave: () => stop(),
      release,
    },
    markerBasis: () => view.markerBasis(),
    targetFrames: (tracks) => view.targetFrames(tracks),
    readHelmAim: () => {
      if (!aiming) return "Tracking";
      const lines = mounts.map((m) => view.helmBearing(shipId, m.mount));
      return lines.some((v) => typeof v === "number")
        ? "In arc"
        : lines.includes("turning")
          ? "Tracking"
          : "Out of arc";
    },
    target: {
      step: choose,
      select: () => false,
      read: () => undefined,
      readings: () => [],
      choose: nothing,
      docking: {
        requestBerth: nothing,
        cancelBerth: nothing,
        leaveBerth: nothing,
        dockByItself: nothing,
        undockByItself: nothing,
        moveCargo: nothing,
        stopCargo: nothing,
        useGate: nothing,
      },
    },
    readOverlay: () => view.fireOverlay(mounts, false, []),
    cruise: toggleCruise,
    view: nothing,
    enter: nothing,
    rename: nothing,
    motion: nothing,
    flash: nothing,
    camera: () => view.straightenView(),
    focusDestination: nothing,
    crew: nothing,
    dismiss: nothing,
    retry: nothing,
  });
  controls.aiming = () => !!mounts.length;
  controls.subscribe({
    press: ({ id, down, repeat }) => {
      if (!down || repeat) return;
      if (id === "target-next" || id === "target-previous")
        choose(id === "target-next" ? 1 : -1);
      else if (id === "fire" || id === "fire-key") firePressed = true;
      else if (id === "cruise") toggleCruise();
      else if (id === "brake") cruise.cancel();
      else if (id === "straighten") view.straightenView();
    },
    aim: ({ x, y }) => {
      view.aimTowards(x, y);
      aiming = true;
    },
    turn: (x, w) => view.steerView(x, w),
  });
  const pointer = (e: PointerEvent) => {
    if (hud.pointerBlocked() || e.pointerType === "touch") return;
    view.setAimPointer(e.clientX, e.clientY);
    aiming = true;
  };
  canvas.addEventListener("pointermove", pointer);
  canvas.addEventListener("pointerdown", (e) => {
    if (hud.pointerBlocked()) return;
    pointer(e);
    if (e.pointerType === "touch") view.setAimPointer(e.clientX, e.clientY);
    const at = view.spaceAtPointer();
    if (at && frame) {
      const idx = targetsAt(frame.elapsed).findIndex(
        (t, i) =>
          frame!.health[i] && Math.hypot(at.x - t.x, at.y - t.y) < t.radius + 2,
      );
      if (idx >= 0) {
        target = idx;
        aiming = false;
      }
    }
    if (e.pointerType !== "touch" && e.button === 0) {
      mouse = firePressed = true;
      canvas.setPointerCapture(e.pointerId);
    }
  });
  for (const type of ["pointerup", "lostpointercapture", "pointercancel"])
    canvas.addEventListener(type, () => {
      mouse = false;
    });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (!hud.pointerBlocked()) view.steerView(0, e.deltaY);
    },
    { passive: false },
  );
  const input = (): DraftControls => {
    const held = controls.isHeld,
      blocked = hud.movementBlocked();
    if (!blocked && controls.aimed) controls.holdAim();
    const at = aiming ? view.spaceAtPointer() : undefined;
    const fire = firePressed || mouse || held("fire") || held("fire-key");
    firePressed = false;
    const braking = !blocked && held("brake");
    if (braking) cruise.cancel();
    const throttle = braking
      ? 0
      : Number(held("forward")) - Number(held("back")) || -controls.move.y;
    return {
      throttle: braking ? 0 : cruise.demand(throttle, trialId, blocked),
      turn: blocked
        ? 0
        : Number(held("left")) - Number(held("right")) || -controls.move.x,
      fire: !blocked && fire,
      target: at ? 255 : target,
      aimX: at?.x ?? 0,
      aimY: at?.y ?? 0,
      boost: !blocked && held("afterburner"),
      cruise: !braking && cruise.active,
      brake: braking,
    };
  };
  const scene = (game: SceneState): SceneState => {
    const f = frame;
    return {
      x: 0,
      y: 0,
      heading: 0,
      ...f?.motion,
      localX: 0,
      localY: 0,
      seated: true,
      interior: false,
      inspect: false,
      grid: false,
      reducedMotion: game.reducedMotion,
      reducedFlash: game.reducedFlash,
      practice: { front: true, spot: false, heading: 0 },
      vistaId: game.vistaId,
      spaceRegion: game.spaceRegion,
      // A listener local to this hull, with no character in the shared world.
      selfCharacterId: trialId,
      mountShipId: shipId,
      shipName: name,
      pilotMounts: mounts,
      mountEvents: events,
      mountAudio: sound.mountAudio,
      flightStamp: f
        ? { scope: trialId, tick: BigInt(Math.round(f.elapsed * 20)) }
        : undefined,
      engineRedline: cruise.active || f?.boosting,
      flightActuators: actuators.map((a, i) => ({
        ...a,
        placedObjectId: shipId + ":" + a.placedObjectId,
        throttle: f?.jets[i] ?? 0,
      })),
      ...rocks.picture(),
    };
  };
  const poll = async () => {
    if (stopped) return;
    if (!calls.connected() || performance.now() - last > 10000)
      return stop("Connection lost");
    if (waiting) return;
    waiting = true;
    try {
      const reply = readServerAnswer<
        DraftFrame | { end: string; frame?: DraftFrame }
      >(await calls.fly({ trialId, ...input() }));
      if (stopped) return;
      if ("end" in reply) {
        frame = reply.frame ?? frame;
        return stop(reply.end);
      }
      last = performance.now();
      frame = reply;
      rocks.receive(frame);
      if (!frame.health[target]) choose(1);
      const now = BigInt(Date.now()) * 1000n;
      // Preserve shots between paints on a slow display. The renderer deduplicates by sequence.
      const recent =
        events?.filter((e) => now - e.activatedMicros < 650000n) ?? [];
      events = [
        ...recent,
        ...frame.shots
          .filter((s) => !recent.some((e) => e.sequence === BigInt(s.sequence)))
          .map((s) => ({
            ...s,
            shipId,
            key: shipId + ":" + s.mountId,
            sequence: BigInt(s.sequence),
            activatedMicros: now,
          })),
      ];
      hud.update(state());
      hud.invalidate();
      redraw();
    } catch {
      stop("Connection lost");
    } finally {
      waiting = false;
    }
  };
  const timer = setInterval(() => void poll(), 50);
  void poll();
  return {
    scene,
    release,
    stop,
    key: (e: KeyboardEvent, pressed: boolean) => {
      if (pressed) controls.keyDown(e.code, e.repeat);
      else controls.keyUp(e.code);
      e.preventDefault();
    },
    audio: (game: SceneState) =>
      sound(scene(game), {
        cruise: cruise.active,
        engineMounts: ship.doc.mounts,
        engineCatalog: ship.catalog.revision,
        powered: true,
      }),
  };
}
export type TrialHelm = ReturnType<typeof trialHelm>;

export function flightReport(bench: ShipBench) {
  const { ui } = bench,
    dialog = createDialog(ui, "flight-result");
  let frame: DraftFrame | undefined,
    reason = "";
  return {
    show: (why: string, next: DraftFrame) => {
      frame = next;
      reason = why;
      dialog.open();
    },
    draw() {
      if (!frame || !dialog.isOpen()) return;
      const f = frame,
        r = f.result;
      const rows = [
        ["Top speed", r.speed.toFixed(1) + " m/s"],
        [
          "Stop from top speed",
          r.stop
            ? r.stop.seconds.toFixed(1) +
              " s · " +
              r.stop.metres.toFixed(1) +
              " m"
            : "No complete stop",
        ],
        ["Fastest turn", r.turn.toFixed(1) + "°/s"],
        ["Peak heat", Math.round(r.heat * 100) + "%"],
        ["Lowest power reserve", r.spareKw.toFixed(1) + " kW"],
        ["Shots fired / hits", r.fired + " / " + r.hits],
        ["Flight mass", (f.massKg / 1000).toFixed(1) + " t"],
        ["Cooling at exit", (-f.heatKw).toFixed(1) + " kW"],
      ];
      dialog.draw({
        title: "Flight results",
        subtitle: reason,
        size: "md",
        actions: [{ id: "return", label: "Back to design", action: nothing }],
        draw: (area) => {
          rows.forEach(([label, value], i) => {
            const y = area.y + i * 30;
            drawText(ui, label!, area.x, y, { size: 15, width: area.w * 0.52 });
            drawText(ui, value!, area.x + area.w, y, {
              align: "right",
              size: 15,
              width: area.w * 0.48,
            });
          });
          return rows.length * 30;
        },
      });
    },
  };
}
