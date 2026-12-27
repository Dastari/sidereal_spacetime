/**
 * npx tsx scripts/prefab-render-harness/room-list.ts OUT.json [plan id ...]
 * Every room of the stations as pictures of station-kit.html for asset-sheet-capture.mjs: the
 * whole room (`room`), and what somebody sees who has just come in by each of its doors (`door`).
 */
import { writeFileSync } from "node:fs";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import { compileStation } from "@sidereal/sim/station-structure";

const [out, ...ids] = process.argv.slice(2),
  /** Two doors nearer than this show the same picture. */
  APART_M = 8,
  STEP_IN_M = 1.6,
  QUERY: Record<string, string> = {
    tumbe: "plan=outpost",
    nelcynda: "plan=nelcynda&faction=riftjack",
    keystone: "plan=keystone",
  };
const shots = [KEYSTONE_PLAN, TUMBE_PLAN, NELCYNDA_PLAN]
  .filter(({ id }) => !ids.length || ids.includes(id))
  .flatMap((plan) => {
    const station = compileStation(plan);
    return [...station.rooms.values()]
      .filter(({ kind }) => kind !== "void")
      .flatMap((room) => {
        const xs = room.polygon.map(([x]) => x),
          ys = room.polygon.map(([, y]) => y),
          [minX, maxX] = [Math.min(...xs), Math.max(...xs)],
          [minY, maxY] = [Math.min(...ys), Math.max(...ys)],
          middle: [number, number] = [(minX + maxX) / 2, (minY + maxY) / 2],
          seen: [number, number][] = [];
        for (const { a, b, kind, passable, rooms } of station.decks.get(
          room.deck,
        )!.openings) {
          if (!passable || kind === "berth" || !rooms.includes(room.id))
            continue;
          const at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
            long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
            across = [(b[1] - a[1]) / long, (a[0] - b[0]) / long];
          for (const side of [1, -1]) {
            const x = at[0]! + side * STEP_IN_M * across[0]!,
              y = at[1]! + side * STEP_IN_M * across[1]!;
            if (station.roomAt(room.deck, x, y)?.id !== room.id) continue;
            if (!seen.some(([u, v]) => Math.hypot(u - x, v - y) < APART_M))
              seen.push([+x.toFixed(2), +y.toFixed(2)]);
            break;
          }
        }
        const shot = (name: string, look: object) => ({
          name: `${plan.id}-${room.id}-${name}`,
          url: `station-kit.html?${QUERY[plan.id]}`,
          ready: "window.__kitReady||window.__kitError",
          size: [1280, 720],
          js: `window.__kitError||window.__kit.look(${JSON.stringify({ ...look, save: true })})`,
          room: { name: room.name, code: room.code, deck: room.deck },
        });
        // The view from the door has all of a small room in it.
        const small = maxX - minX <= 24 && maxY - minY <= 16 && seen.length;
        return [
          ...(small
            ? []
            : [
                shot("room", {
                  ...{ x: middle[0], y: middle[1], deck: room.deck },
                  // The whole room, with a margin for its walls.
                  zoom: Math.min(
                    24,
                    Math.max(
                      6,
                      (maxY - minY) * 0.42 + 2,
                      (maxX - minX) * 0.32 + 1.5,
                    ),
                  ),
                  stand: seen[0] ?? middle,
                }),
              ]),
          ...seen
            .slice(0, small ? 1 : 3)
            .map(([x, y], i) =>
              shot(`door${i}`, { x, y, deck: room.deck, aim: false }),
            ),
        ];
      });
  });
writeFileSync(out!, JSON.stringify(shots));
console.log(
  shots.length,
  "pictures of",
  new Set(shots.map(({ name }) => name.replace(/-[^-]+$/, ""))).size,
  "rooms",
);
