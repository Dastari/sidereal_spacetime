import { t } from "spacetimedb/server";

/** Views of the demonstration rooms (stairs, ladder), which are gone. A page of release 50 that is
 * still open asks for them, so they answer with nothing until release 52. */
export const traversalProjection = t.row("ConstructionTraversalStatus", {
  characterId: t.string().primaryKey(),
  traversalId: t.string(),
  instanceId: t.string(),
  linkId: t.string(),
  sourceDeckId: t.string(),
  destinationDeckId: t.string(),
  phase: t.string(),
  interruption: t.string(),
  revision: t.u64(),
  x: t.f64(),
  y: t.f64(),
  z: t.f64(),
});
export const traversalLinkProjection = t.row(
  "ConstructionTraversalLinkIntent",
  {
    id: t.string().primaryKey(),
    characterId: t.string(),
    instanceId: t.string(),
    linkId: t.string(),
    visitId: t.string(),
    sourceDeckId: t.string(),
    destinationDeckId: t.string(),
    locationRevision: t.u64(),
    instanceRevision: t.u64(),
    linkRevision: t.u64(),
    atLanding: t.bool(),
    x: t.f64(),
    y: t.f64(),
    z: t.f64(),
  },
);
export const stairWalkProjection = t.row("ConstructionStairWalkStatus", {
  characterId: t.string().primaryKey(),
  walkId: t.string(),
  instanceId: t.string(),
  stairId: t.string(),
  sourceDeckId: t.string(),
  visitId: t.string(),
  phase: t.string(),
  egressOnly: t.bool(),
  interruption: t.string(),
  revision: t.u64(),
  x: t.f64(),
  y: t.f64(),
  z: t.f64(),
});
export const stairEgressProjection = t.row("ConstructionStairEgressGeometry", {
  characterId: t.string().primaryKey(),
  instanceId: t.string(),
  stairId: t.string(),
  visitId: t.string(),
  lowerDeckId: t.string(),
  upperDeckId: t.string(),
  sourceDeckId: t.string(),
  adapterId: t.string(),
  adapterRevision: t.string(),
  auditSha256: t.string(),
  proofHash: t.string(),
});
export const nobody = () => [];
