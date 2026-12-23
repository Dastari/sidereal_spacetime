/** The iron line on the Works floor of the station plan (#565), as rows a client
 * would get, and the machine window over it. No server: the ore is made up. */
import type { StationPlan } from "@sidereal/content/station-plan";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { stationDeckId, wingToStation } from "@sidereal/sim/station-structure";
import { openMachineService } from "../../apps/client/src/station-factory";
import { lineRow } from "./line-row";

export function factoryReview(
  stationId: string,
  plan: StationPlan,
  now: () => bigint,
  query: URLSearchParams,
) {
  const design = lineDesign("keystone-iron")!;
  const room = plan.rooms.find(({ id }) => id === "factory")!;
  const wing = plan.wings.find(({ id }) => id === room.wing)!;
  const [x, y] = wingToStation(wing, design.origin);
  const row = lineRow(
    design,
    {
      instanceId: stationId,
      deckId: stationDeckId(stationId, room.deck),
      x,
      y,
    },
    now(),
    query,
  );
  const [startX, startY] = (query.get("at") ?? "8,-1.2").split(",").map(Number);
  const connection = {
    isActive: true,
    db: { visibleFactoryLines: { id: { find: () => row } } },
  } as unknown as Parameters<typeof openMachineService>[0];
  const service = query.has("window")
    ? openMachineService(
        connection,
        () => {},
        () => `${row.id}#smelter`,
        // The review has a time of its own, and the scene draws by it too.
        () => Number(now()) / 1000,
      )
    : undefined;
  let steps = 0;
  return {
    rows: [row],
    start: [room.deck, x + startX!, y + startY!] as const,
    walk: {
      // Walks into the machine and along it: the line must stop the feet.
      next: (): [number, number] | undefined => {
        steps++;
        return query.has("push") && steps > 20 ? [1.2, 4.8] : undefined;
      },
      route: () => ({ step: 0, of: 1 }),
    },
    draw: (ui: CanvasUI) => service?.display.draw(ui),
  };
}
