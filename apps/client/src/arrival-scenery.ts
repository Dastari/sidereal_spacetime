import type { DbConnection } from "@sidereal/net";
import { scenicBody } from "@sidereal/content/shared-system";
import { rockLook } from "@sidereal/content/star-systems";
import type { ArrivalScene, SpaceBodyState } from "@sidereal/render";

type Db = DbConnection["db"];
type Page = NonNullable<ReturnType<Db["ownArrivalScenery"]["page"]["find"]>>;
const still = { heading: 0, omega: 0, vx: 0, vy: 0 };

/** Renderer-only scratch data. Never merge these into the current system, map,
 * contacts, targets, audio emitters, or motion interpolation. */
export function arrivalReader() {
  let previous: Page[] = [];
  let scene: ArrivalScene | undefined;
  return (db: Db | undefined) => {
    const pages = db?.ownArrivalScenery;
    if (!pages?.count()) {
      if (scene) {
        scene = undefined;
        previous = [];
      }
      return;
    }
    const next = [...pages.iter()].sort((a, b) => a.page - b.page);
    if (
      previous.length === next.length &&
      next.every((p, i) => p === previous[i])
    )
      return scene;
    const first = next[0];
    if (
      !first ||
      next.some(
        (p, i) =>
          p.page !== i ||
          p.startMicros !== first.startMicros ||
          p.systemId !== first.systemId,
      )
    )
      return;
    previous = next;
    const { startMicros, systemId, x, y, stations, gates, mode } = first;
    const bodies = next.flatMap((page) =>
      page.bodies.map(({ starJson, ...body }): SpaceBodyState => ({
        ...still,
        ...body,
        ...scenicBody(body),
        star: starJson ? JSON.parse(starJson) : undefined,
      })),
    );
    const rocks = next.flatMap((page) =>
      page.rocks.map((rock): SpaceBodyState => ({
        ...still,
        ...rock,
        kind: "asteroid",
        appearance: rockLook(systemId),
      })),
    );
    const sky = next[1];
    scene = {
      committed: true,
      startMicros,
      systemId,
      x,
      y,
      stations,
      gates,
      mode,
      bodies,
      rocks,
      complete: next.length === 6,
      region: sky?.regionsJson ? JSON.parse(sky.regionsJson) : undefined,
      backgroundId: sky?.backgroundId,
    };
    return scene;
  };
}
