/** Gallery samples of the station screens. Nothing is sent. */
import { MAX_DRONES } from "@sidereal/sim/drones";
import {
  createDroneBoard,
  createDroneSetup,
  FIRST_ORDER,
  type DroneConsoleState,
} from "./drone-console";
import { drawSpecimens, type KitPage } from "./kit/gallery-page";
import { drawStationLiftPanel, drawStationWayNotice } from "./station-lift";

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

const drones: KitPage = {
  id: "drones",
  title: "Drone console",
  create: (ui) => {
    const setup = createDroneSetup(ui, "gallery-drones"),
      board = createDroneBoard(ui, "gallery-board");
    let order = FIRST_ORDER,
      endlessAmmo = false,
      standing = 0;
    return ({ area: r }) => {
      const wide = r.w >= 860,
        column = wide ? (r.w - 24) / 2 : r.w,
        touch = ui.pointerType === "touch";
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
      const height = setup.draw(
        { ...r, w: column },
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
        ? { x: r.x + column + 24, y: r.y }
        : { x: r.x, y: r.y + height + 24 };
      board.draw({ ...at, w: column, h: 260 }, state);
      return wide ? Math.max(height, 260) : height + 24 + 260;
    };
  },
};

const lift: KitPage = {
  id: "lift",
  title: "Lift and doors",
  create: (ui) => {
    let called = 1;
    return ({ area }) =>
      drawSpecimens(ui, area, [
        {
          label: "The panel inside a lift",
          height: 206,
          draw: (r) =>
            drawStationLiftPanel(
              ui,
              r,
              {
                liftId: "gallery",
                stops: [
                  { deck: 1, name: "West lobby" },
                  { deck: 2, name: "The Atrium" },
                  { deck: 3, name: "Ring walk" },
                ],
                at: 3,
                phase: "open",
                to: 3,
                called: [called],
              },
              (deck) => {
                called = deck;
                ui.invalidate();
              },
            ),
        },
        {
          label: "What a closed door says",
          height: 206,
          draw: (r) => {
            for (const [i, notice] of (
              [
                { kind: "staff-only" },
                { kind: "locked" },
                { kind: "gate", reasons: ["weapon-drawn"] },
              ] as const
            ).entries())
              drawStationWayNotice(
                ui,
                { ...r, y: r.y + i * 66, h: 58 },
                notice,
              );
          },
        },
      ]);
  },
};

export const pages: readonly KitPage[] = [drones, lift];
