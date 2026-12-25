import { gameAudio } from "./game-audio";
import { weaponProfileOf } from "@sidereal/render/game-sound";
import { playReload } from "./game-audio-events";
import {
  createTrainingStation,
  canCarryFlashlight,
  arenaOutfits,
  practiceItems,
  LANES,
  stores,
  type Lane,
  type Settings,
  type FactoryReading,
  type Reading,
  type TrainingStation,
} from "@sidereal/render/training-station";
import {
  createTrainingHud,
  type TrainingAction,
} from "@sidereal/canvas-ui/training";
import type { ActionId } from "@sidereal/canvas-ui";
import { DIRECTIONS } from "./flight-controls";
import { listenForPlayer, playerControls } from "./player-input";
import { mountCanvasOverlay } from "@sidereal/canvas-ui/canvas-overlay";

const kit = Array.from(practiceItems, ([id, item]) => ({
  id,
  label: item.name,
}));
const lanes = Object.keys(LANES) as Lane[];
export function startPractice(parent: HTMLElement) {
  gameAudio.update({
    scene: "training",
    speed: 0,
    thrust: 0,
    cruise: false,
    powered: true,
  });
  document.title = "Training station · Sidereal";
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none";
  parent.appendChild(canvas);
  const hud = mountCanvasOverlay("Training station");
  const events = new AbortController();
  const { signal } = events;
  let settings: Settings = {
    lane: "Range",
    revision: 0,
    selected: "compact-carbine",
    combat: true,
    crouching: false,
    pitch: 0.82,
    targetRate: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1,
  };
  let reading: Reading | undefined;
  let factory: FactoryReading | undefined;
  let message = "Loading training station…";
  let stage: TrainingStation | undefined;
  const use = () => playerControls.word("interact");
  const near = () => stores[reading?.near ?? -1];
  const uniform = arenaOutfits.find((o) => o.id === "t1")!.gear;
  const look = () => ({
    ...uniform,
    equipmentItem: practiceItems.get(settings.selected)?.crewItemId,
    visorOpen: !!settings.visorOpen,
  });
  let appearance = look();
  function change(next: Partial<Settings>) {
    settings = { ...settings, ...next };
    if (next.selected || "visorOpen" in next) appearance = look();
    stage?.configure(settings, appearance);
    ui.invalidate();
  }
  const weapon = () => ({
    profile: weaponProfileOf(settings.selected),
    characterId: "self",
  });
  function equip(id: string) {
    settings = { ...settings, selected: id };
    gameAudio.cancelWeapon("self");
    gameAudio.arm(weapon().profile);
    gameAudio.weapon({ ...weapon(), kind: "part", part: "equip" });
    reading = undefined;
    change({ selected: id, combat: true });
  }
  function choose(action: TrainingAction, value = "") {
    gameAudio.play("click");
    switch (action) {
      case "lane": {
        const lane = lanes.find((l) => l === value);
        // People look around in the factory. V still raises the held item.
        if (lane)
          change({
            lane,
            revision: settings.revision + 1,
            combat: lane !== "Factory",
          });
        break;
      }
      case "combat":
        change({ combat: !settings.combat });
        break;
      case "crouch":
        change({ crouching: !settings.crouching });
        break;
      case "flashlight":
        if (canCarryFlashlight(settings.selected))
          change({
            secondaryHandOccupied: !settings.secondaryHandOccupied,
            combat: true,
          });
        break;
      case "visor":
        if (reading?.visor) change({ visorOpen: !settings.visorOpen });
        break;
      case "speed":
        change({ targetRate: Number(value) });
        break;
      case "reset":
        stage?.reset(false);
        break;
      case "restock":
        stage?.reset(true);
        break;
      case "use":
        stage?.use(equip, undefined, near()?.model === "supply-crate");
        break;
      case "reload":
        stage?.reload();
        break;
      case "wear":
        stage?.wear(value);
        break;
      case "gear":
        equip(value);
        break;
      case "factory-speed":
        stage?.factory?.setSpeed(Number(value) as FactoryReading["speed"]);
        break;
      case "factory-power":
        stage?.factory?.setPower(!factory?.powered);
        break;
      case "factory-store":
        stage?.factory?.setShut(!factory?.shut);
        break;
      case "factory-restart":
        stage?.factory?.restart();
        break;
      case "exit":
        if (new URLSearchParams(location.search).get("from") === "game")
          window.close();
        else location.assign(location.pathname);
        break;
    }
  }
  const ui = createTrainingHud(
    hud.canvas,
    () => {
      const store = near();
      const item = practiceItems.get(settings.selected)!;
      const supply = reading?.supply;
      const status = settings.combat
        ? item.name +
          (supply
            ? "  ·  " +
              (supply.reloading
                ? "Reloading"
                : supply.loaded +
                  "/" +
                  supply.capacity +
                  "  ·  " +
                  supply.reserve +
                  " spare")
            : "")
        : "Exploration  ·  " + (settings.crouching ? "Crouched" : "Standing");
      return {
        kit,
        outfits: arenaOutfits,
        lanes,
        ...settings,
        crouch: settings.crouching,
        flashlight: canCarryFlashlight(settings.selected)
          ? !!settings.secondaryHandOccupied
          : undefined,
        visor: reading?.visor ? !!settings.visorOpen : undefined,
        worn: reading?.worn ?? "original",
        rate: settings.targetRate,
        targets: reading?.hp ?? [],
        status,
        factory:
          settings.lane === "Factory"
            ? {
                speed: factory?.speed ?? 1,
                powered: factory?.powered ?? true,
                shut: !!factory?.shut,
                made: (factory?.made ?? [])
                  .map((m) => m.name + " " + m.count)
                  .join("  ·  "),
              }
            : undefined,
        feedback:
          message ||
          (settings.lane === "Factory" && !factory
            ? "Starting the test factory…"
            : reading?.notice) ||
          "",
        nearby: !store
          ? ""
          : store.model === "supply-crate"
            ? use() + " · Collect spare (" + reading?.count + ")"
            : store.model === "gear-rack"
              ? use() + " · Cycle rack gear"
              : use() + " · Swap with " + reading?.outfit,
      };
    },
    choose,
    () => stage?.blur(),
    () => stage,
    playerControls,
  );
  try {
    stage = createTrainingStation(canvas, appearance, {
      footstep: () => gameAudio.play("step", 0.64),
      report: (text) => {
        message = text;
        ui.invalidate();
      },
      reportFactory: (next) => {
        factory = next;
        ui.invalidate();
      },
      reportRange: (next) => {
        const old = reading;
        if (next.supply && old?.supply) {
          if (next.supply.loaded < old.supply.loaded)
            gameAudio.weapon({ ...weapon(), kind: "shot" });
          if (next.supply.reloading && !old.supply.reloading)
            playReload(
              gameAudio,
              weapon().profile,
              "self",
              undefined,
              settings.selected,
            );
          if (next.supply.reserve > old.supply.reserve)
            gameAudio.play("pickup");
          if (next.hp.some((hp, i) => hp < old.hp[i]))
            gameAudio.weapon(
              { ...weapon(), kind: "impact", surface: "soft", delay: 0.03 },
              { own: false, pan: 0, distance: 5 },
            );
        }
        reading = next;
        ui.invalidate();
      },
    });
    stage.configure(settings, appearance);
  } catch {
    message = "Could not start WebGL. Reload to retry.";
    ui.invalidate();
  }
  const move = (e: PointerEvent) => {
    if (ui.pointerBlocked() || ui.blocked()) {
      stage?.trigger(false);
      return;
    }
    stage?.pointer(e.clientX, e.clientY);
  };
  hud.canvas.addEventListener("pointermove", move, { signal });
  hud.canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || ui.blocked() || ui.pointerBlocked()) return;
      move(e);
      if (settings.combat && stage) {
        hud.canvas.setPointerCapture(e.pointerId);
        stage.trigger(true);
      }
    },
    { signal },
  );
  hud.canvas.addEventListener(
    "lostpointercapture",
    () => stage?.trigger(false),
    { signal },
  );
  hud.canvas.addEventListener(
    "wheel",
    (e) => {
      if (ui.diagnostics.scroll(e.deltaY, e.clientX, e.clientY))
        e.preventDefault();
      else if (!ui.pointerBlocked()) stage?.zoom(e);
    },
    { passive: false, signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || ui.blocked())
        return;
      if (e.code === "F3") {
        e.preventDefault();
        ui.diagnostics.toggle();
        return;
      }
    },
    { signal },
  );
  const actions: Partial<Record<ActionId, TrainingAction>> = {
    crouch: "crouch",
    combat: "combat",
    interact: "use",
    reload: "reload",
    visor: "visor",
  };
  const unlisten = [
    listenForPlayer(),
    playerControls.subscribe({
      press({ id, down, repeat, source, stick }) {
        stage?.setStick(playerControls.move);
        if (!down) {
          stage?.keys.delete(id);
          if (id === "fire") stage?.trigger(false);
          return;
        }
        if (ui.blocked()) return;
        const action = actions[id];
        if (action) {
          if (!repeat) choose(action);
        } else if (id === "fire") {
          // The mouse has its own press, with a place to aim at.
          if (source === "keyboard" || !settings.combat) return;
          playerControls.holdAim();
          stage?.trigger(true);
        } else if (id === "sprint" || DIRECTIONS.some((d) => d === id)) {
          if (!stick && !repeat) stage?.keys.add(id);
        } else return;
        return true;
      },
      aim: ({ x, y }) => stage?.aimTowards(x, y),
      turn: (_, wheel) => wheel && stage?.zoom({ deltaY: wheel }),
    }),
  ];
  playerControls.situation = () => "foot";
  playerControls.aiming = () => settings.combat;
  const steer = setInterval(() => stage?.setStick(playerControls.move), 16);
  return {
    dispose() {
      clearInterval(steer);
      for (const run of unlisten) run();
      gameAudio.update();
      events.abort();
      ui.diagnostics.dispose();
      ui.dispose();
      stage?.dispose();
      hud.dispose();
      canvas.remove();
    },
  };
}
