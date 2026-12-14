import { it, expect } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { readConstructionDraft } from "@sidereal/sim/construction-transactions";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import {
  applyShipDraftOperation,
  parseShipDraftOperationJson,
} from "@sidereal/sim/ship-draft-ops";
import { buildPublication } from "./publish";
import { setRoomDressing } from "./room-dressing";
import { workspaceDraft } from "./workspace-dressing";

const catalog = defaultPrefabComponentCatalog();
const base = prefabById("fed.m.crest")!;
const publish = (doc: typeof base) =>
  buildPublication({ prefabConstructionDocument }, doc, catalog).documentJson;
it("selects a single operation only when it matches the requested publication", () => {
  let doc = base;
  for (const choice of [0, null, undefined, 17]) {
    const edited = setRoomDressing(doc, "lounge", choice);
    const draft = workspaceDraft(
      publish(edited),
      readConstructionDraft(publish(doc)).canonical,
    );
    const op = parseShipDraftOperationJson(JSON.stringify(draft.operation));
    const next = applyShipDraftOperation(doc, op, catalog);
    expect(readConstructionDraft(publish(next.document)).sha256).toBe(
      readConstructionDraft(draft.documentJson).sha256,
    );
    doc = edited;
  }
  expect(workspaceDraft(publish(doc))).toEqual({ documentJson: publish(doc) });
  expect(
    workspaceDraft(publish(setRoomDressing(doc, "q1", 2)), publish(base))
      .operation,
  ).toBeUndefined();
  expect(
    workspaceDraft(publish({ ...doc, name: "New name" }), publish(base))
      .operation,
  ).toBeUndefined();
});
it("preserves existing installed objects and service routes during single and grouped edits", () => {
  const state = applyShipDraftOperation(
    base,
    {
      kind: "route_service_pipe",
      id: "bus",
      deckIndex: 0,
      channel: "power",
      waypoints: [
        [4, 4],
        [10, 4],
      ],
    },
    catalog,
  );
  const installed = applyShipDraftOperation(
    state,
    {
      kind: "place_furnishing",
      placementId: "table",
      deckIndex: 0,
      objectId: "pale-studless.table.standard",
      x: 15,
      y: 8,
      yaw: 0,
      footprintM: [1, 0.8],
    },
    catalog,
  );
  const withExtensions = (doc: typeof base) =>
    readConstructionDraft(
      JSON.stringify(
        prefabConstructionDocument(doc, catalog, undefined, installed),
      ),
    );
  const remote = withExtensions(base);
  const single = setRoomDressing(base, "lounge", null);
  for (const edit of [single, setRoomDressing(single, "q1", 0)]) {
    const draft = workspaceDraft(publish(edit), remote.canonical);
    expect(draft.retained).toEqual({ furnishings: 1, routes: 1 });
    expect(readConstructionDraft(draft.documentJson).sha256).toBe(
      withExtensions(edit).sha256,
    );
  }
});
