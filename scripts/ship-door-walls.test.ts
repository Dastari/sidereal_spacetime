/** A door the server keeps shut must stop the player's own picture too, or the walk snaps back. */
import { expect, test } from "vitest";
import { createDebugCollisionSource } from "../packages/render/src/debug-collision-source";
import { createWorldTestContext } from "../packages/world/src/module-test-harness";
import {
  FED_BASTION_PIN,
  FED_WAYFARER_PLAN_PIN,
} from "../packages/world/src/prefab-ship-pins";
import { shipPrefabBinding } from "../packages/world/src/ship-logic";

test.each([FED_WAYFARER_PLAN_PIN, FED_BASTION_PIN])(
  "every inner door of a built $id that is shut is a wall on both sides",
  (pin) => {
    const w = createWorldTestContext(),
      db = w.harness.db as any;
    w.configureStarterPrefab(pin);
    const { shipId } = w.enterPlayer(w.connectDevPlayer("walker"), "Walker"),
      { documentJson } = db.constructionInstance.id.find(shipId),
      { layout } = JSON.parse(documentJson),
      known = new Set(layout.openings.map((o: { id: string }) => o.id)),
      doors = shipPrefabBinding(db, shipId)!.logic!.doors.filter(
        (d) => d.openingId && known.has(d.openingId),
      ),
      source = createDebugCollisionSource({
        instanceId: shipId,
        documentJson,
      } as Parameters<typeof createDebugCollisionSource>[0]),
      walls = (open: boolean) =>
        source
          .resolve({
            deckId: layout.playableDeckId,
            logicDoors: new Map(doors.map((d) => [d.doorId, open])),
          })
          .frames[0]!.segments.map((s) => s.id)
          .filter((id) => id.startsWith("opening:"));
    expect(doors.length).toBeGreaterThan(0);
    expect(walls(true)).toEqual([]);
    expect(walls(false).sort()).toEqual(
      doors.map((d) => "opening:" + d.openingId).sort(),
    );
  },
  60_000,
);
