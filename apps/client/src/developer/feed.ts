import { rockLook } from "@sidereal/content/star-systems";
import { SharedWorldStore } from "@sidereal/net";
import type { SpaceBodyState } from "@sidereal/render";
import type { LookAnswer } from "./answers";

/**
 * Puts answers of the server where the renderer looks for other ships and for bodies, so the tool
 * draws the world with the game's own picture of it.
 */
export function createDeveloperFeed(
  store = new SharedWorldStore(() => performance.now()),
) {
  const shown = {
    ships: new Set<string>(),
    bodies: new Set<string>(),
  };
  let rocks: readonly SpaceBodyState[] = [],
    system = "";
  const still = { heading: 0, omega: 0, vx: 0, vy: 0 };
  return {
    store,
    /** More rocks than the store holds bodies, and none of them moves. */
    rocks: () => rocks,
    accept(answer: LookAnswer, systemId: string, receivedAtMs?: number) {
      const at = {
        systemId,
        cellX: 0n,
        cellY: 0n,
        serverTick: BigInt(answer.tick),
      };
      store.batch(() => {
        if (system !== systemId) {
          store.beginEpoch();
          shown.ships.clear();
          shown.bodies.clear();
          rocks = [];
          system = systemId;
          store.upsert("admission", {
            characterId: "developer",
            shipId: "developer",
            systemId,
            revision: 0n,
          });
        }
        const epoch = store.getEpoch();
        const gone = new Set(shown.ships);
        for (const s of answer.ships) {
          gone.delete(s.id);
          shown.ships.add(s.id);
          const { x, y, vx, vy, heading, omega } = s;
          store.upsert(
            "shipMotion",
            { shipId: s.id, ...at, ...{ x, y, vx, vy, heading, omega } },
            epoch,
            receivedAtMs,
          );
          store.upsert("shipDescription", {
            shipId: s.id,
            displayName: s.name,
            publishedExteriorAssetId: s.asset,
            appearanceRevision: BigInt(s.assetRevision),
          });
        }
        for (const id of gone) {
          shown.ships.delete(id);
          store.remove("shipMotion", id);
          store.remove("shipDescription", id);
        }
        if (answer.bodies) {
          const lost = new Set(shown.bodies);
          for (const b of answer.bodies) {
            lost.delete(b.id);
            shown.bodies.add(b.id);
            const { x, y, vx, vy, heading, omega } = b,
              { kind, appearance, seed, radius, height } = b;
            store.upsert(
              "bodyMotion",
              { bodyId: b.id, ...at, ...{ x, y, vx, vy, heading, omega } },
              epoch,
              receivedAtMs,
            );
            store.upsert("bodyDescription", {
              bodyId: b.id,
              name: b.name,
              ...{ kind, appearance, seed, radius, height },
            });
          }
          for (const id of lost) {
            shown.bodies.delete(id);
            store.remove("bodyMotion", id);
            store.remove("bodyDescription", id);
          }
        }
      });
      if (answer.rocks)
        rocks = answer.rocks.map((r) => ({
          ...still,
          ...{ id: r.id, kind: "asteroid", appearance: rockLook(systemId) },
          ...{ x: r.x, y: r.y, height: r.height },
          ...{ radius: r.radius, seed: r.seed },
        }));
    },
    dispose: () => store.dispose(),
  };
}
export type DeveloperFeed = ReturnType<typeof createDeveloperFeed>;
