/** Gallery sample of the drone console and its damage board. Nothing is sent. */
import { MAX_DRONES } from "@sidereal/sim/drones";
import {
  createDroneBoard,
  createDroneSetup,
  FIRST_ORDER,
  type DroneConsoleState,
} from "./drone-console";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

const SCORES: DroneConsoleState["scores"] = [
  ["Sample one", true, 300, 66, 45, 3, 33.4, 31.3],
  ["Sample two", false, 184, 58, 26, 1, 21.8, 22.6],
].map(([name, own, damage, shots, hits, kills, farthestM, bestDps], i) => ({
  id: String(i),
  name: name as string,
  own: own as boolean,
  damage: damage as number,
  taken: 49,
  shots: shots as number,
  hits: hits as number,
  kills: kills as number,
  falls: 0,
  farthestM: farthestM as number,
  dps: bestDps as number,
  bestDps: bestDps as number,
}));
const FALLS: DroneConsoleState["falls"] = [
  ["Trooper", "Carbine", "shot", 7.7, 3.1],
  ["Trooper", "Carbine", "shot", 5.7, 2.4],
  ["Sniper", "Frag charge", "blast", 14.2, 0.9],
].map(([drone, weapon, how, distanceM, seconds], i) => ({
  id: String(i),
  name: SCORES[i % 2]!.name,
  drone: drone as string,
  number: i + 1,
  level: 3,
  weapon: weapon as string,
  how: how as string,
  distanceM: distanceM as number,
  seconds: seconds as number,
  atMs: i,
}));

/** Draws the page and returns how far it can scroll. */
export function createDroneGallery(ui: CanvasUI) {
  const setup = createDroneSetup(ui, "gallery-drones"),
    board = createDroneBoard(ui, "gallery-board");
  let order = FIRST_ORDER,
    endlessAmmo = false,
    standing = 0;
  return (r: Rect, scrollY: number) => {
    const wide = r.w >= 860,
      column = wide ? (r.w - 24) / 2 : r.w,
      touch = ui.pointerType === "touch";
    let used = 0;
    ui.scrollRegion(r, () => {
      const state: DroneConsoleState = {
        standing,
        room: MAX_DRONES - standing,
        wave: 0,
        endlessAmmo,
        armour: [
          { value: "none", label: "None" },
          { value: "light", label: "Light" },
          { value: "heavy", label: "Heavy" },
        ],
        scores: SCORES,
        falls: FALLS,
      };
      const top = r.y - scrollY;
      const height = setup.draw(
        { ...r, y: top, w: column },
        state,
        order,
        (next) => {
          order = next;
          ui.invalidate();
        },
        {
          spawn: ({ count }) => {
            standing += count;
            ui.invalidate();
          },
          clear: () => {
            standing = 0;
            ui.invalidate();
          },
          ammo: (on) => {
            endlessAmmo = on;
            ui.invalidate();
          },
          close: () => {},
        },
        touch,
      );
      const at = wide
        ? { x: r.x + column + 24, y: top }
        : { x: r.x, y: top + height + 24 };
      board.draw({ ...at, w: column, h: 260 }, state);
      used = wide ? Math.max(height, 260) : height + 24 + 260;
    });
    return Math.max(0, used - r.h);
  };
}
