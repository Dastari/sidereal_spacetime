import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { transformSurfaceFrame } from "./batch";
import type { AuthoredPrimitive } from "./wayfarer-authored-study";
import { G, TEXEL, type Pt } from "@sidereal/content/construction-grammar";
import {
  canopySegments,
  deckVolume,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type {
  AuthoredTemplateClipPlane,
  AuthoredTemplateInstance,
  AuthoredTemplatePlan,
} from "@sidereal/sim/authored-template-plan";

const direction = (a: Pt, b: Pt): Pt => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  return [dx / length, dy / length];
};
const same = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6;

/** Replace the loaded study's bow only. Keep the original authority and clip plan. */
export function applyOrbitalBow(
  doc: ShipPrefabDocumentV1,
  plan: AuthoredTemplatePlan,
  pieces: ReadonlyMap<string, unknown>,
) {
  if (pieces.has("bow.armor")) {
    // Pitched modules already carry the exact keel, roof and neighbouring miter planes.
    for (const row of plan.instances) {
      if (row.verticalProfile && row.piece.startsWith("hull.straight."))
        row.piece = "bow.armor";
    }
  }
  if (
    !pieces.has("bow.glass") ||
    !pieces.has("bow.joint") ||
    !pieces.has("bow.armor")
  )
    return;
  // Preserve explicit upright glazing and its native placement family.
  const edges = doc.edges.filter((edge) => edge.type === "canopy");
  if (!edges.length) return;
  const projecting = { ...doc, edges };
  const additions: AuthoredTemplateInstance[] = [];
  // Panel IDs must be stable when the remote loader omits deck-only lining.
  let panelId = 0;
  for (const volume of doc.volumes) {
    const { outline, z } = volumeGeometry(volume);
    if (!outline) continue;
    const offset = volume.deck * G.deck.pitchTexels * TEXEL;
    const base =
      offset +
      Math.max(
        0,
        z[0] - (volume.kind === "hull" ? G.tierRule.skirtTexels : 0),
      ) *
        TEXEL;
    const roof = offset + z[1] * TEXEL;
    const cut = Math.min(roof, offset + G.deck.shellCutTexels * TEXEL);
    const split =
      cut > base &&
      cut < roof &&
      deckVolume(doc, volume.deck)?.volume.id === volume.id;
    for (const loop of [outline.outer, ...outline.holes]) {
      const runs = canopySegments(projecting, loop);
      if (!runs.length) continue;
      const place = (
        piece: string,
        centre: Pt,
        u: Pt,
        width: number,
        clipPlanes?: AuthoredTemplateClipPlane[],
      ) => {
        // A key wraps the ends of both rails. Let its lips stand proud of
        // the crown, sill and underside instead of sharing their depth.
        const lip = piece === "bow.glass" ? 0 : 0.016;
        const panel = (
          view: AuthoredTemplateInstance["view"],
          top: number,
        ): AuthoredTemplateInstance => ({
          object: `${volume.id}:orbital-bow:${panelId++}:${view}`,
          piece,
          view,
          region: volume.id,
          clipPlanes,
          role: piece === "bow.glass" ? "glass" : "hull",
          matrix: [
            [u[0] * width, u[1], 0, centre[0] - (u[0] * width) / 2],
            [u[1] * width, -u[0], 0, centre[1] - (u[1] * width) / 2],
            [0, 0, top - base + 2 * lip, base - lip],
            [0, 0, 0, 1],
          ],
        });
        const deck = split ? panel("deck", cut) : undefined;
        if (deck) additions.push(deck);
        additions.push(panel(split ? "flight" : "both", roof));
        return deck;
      };
      // Use one bisector for the two rail miters, their linings and the
      // key. Clip in ship space before the shared rake, just like the hull.
      const corners: { piece: string; p: Pt; tangent: Pt; width: number }[] =
        [];
      // Only changes of heading need a keystone. Straight seams already have paired jambs.
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i];
        const incoming = runs.some(([, b]) => same(b, p));
        const outgoing = runs.some(([a]) => same(a, p));
        if (!incoming && !outgoing) continue;
        const a = direction(loop[(i + loop.length - 1) % loop.length], p);
        const b = direction(p, loop[(i + 1) % loop.length]);
        const cosine = Math.min(1, Math.hypot(a[0] + b[0], a[1] + b[1]) / 2);
        if (cosine < 1e-6 || (incoming && outgoing && cosine > 1 - 1e-6))
          continue;
        // A full-depth end cap seals the edge against an upright hull. Between
        // panes the shallower raked post follows the same rake as the glazing.
        const width = Math.max(0.28, 1.26 * Math.sqrt(1 - cosine * cosine));
        corners.push({
          piece: incoming && outgoing ? "bow.joint" : "bow.armor",
          p,
          tangent: [(a[0] + b[0]) / (2 * cosine), (a[1] + b[1]) / (2 * cosine)],
          width,
        });
      }
      // Share the run equally. A short final sliver would compress a complete pane.
      for (const [a, b] of runs) {
        const u = direction(a, b);
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const count = Math.max(1, Math.round(length));
        const width = length / count;
        for (let i = 0; i < count; i++) {
          const t = (i + 0.5) * width;
          const centre: Pt = [a[0] + u[0] * t, a[1] + u[1] * t];
          const clips: AuthoredTemplateClipPlane[] = [];
          for (const {
            p,
            tangent: [x, y],
          } of corners) {
            if (i === 0 && same(a, p))
              clips.push([x, y, 0, -x * p[0] - y * p[1]]);
            if (i === count - 1 && same(b, p))
              clips.push([-x, -y, 0, x * p[0] + y * p[1]]);
          }
          const pane = place("bow.glass", centre, u, width, clips);
          // The lining borrows the exact cutaway pane transform, including
          // the bridge rake. Omit concealed hardware in flight and on remote hulls.
          if (!pane) continue;
          const edge = Math.min(i, count - 1 - i);
          const lining =
            count <= 2 || edge % 3 === 1
              ? "bow.repeater"
              : edge % 3 === 0
                ? "bow.demister"
                : "bow.access";
          if (pieces.has(lining))
            additions.push({
              ...pane,
              object: pane.object + ":lining",
              role: "hull",
              piece: lining,
            });
        }
      }
      for (const { piece, p, tangent, width } of corners)
        place(piece, p, tangent, width);
    }
  }
  if (!additions.length) return;
  plan.instances.push(...additions);
  plan.retainedLegacyPieces = plan.retainedLegacyPieces.filter(
    (id) => !id.startsWith("canopy.") || id.startsWith("canopy.upright."),
  );
}

/** A wraparound bridge on a top deck may narrow towards its roof. Both the
 * glass and adjoining roof tiles use this one profile. Never move a lower
 * socket or shear a deck supporting another floor. */
export function bridgeRake(doc: ShipPrefabDocumentV1, singleDeck = false) {
  const canopy = doc.edges.find(
    (e) => e.type === "canopy" && e.a[0] === e.b[0] && e.a[1] < e.b[1],
  );
  if (!canopy || doc.authoredGameplay) return;
  const start = canopy.a[0];
  const outline = deckVolume(doc, 0)?.outline;
  if (!outline) return;
  const span = Math.max(...outline.outer.map(([x]) => x)) - start;
  if (span < 2 || span > 7) return;
  return {
    start,
    // Keep the playable helm clear on single decks. A second-storey cap
    // has no helm at the front and can tuck farther back.
    fraction: singleDeck
      ? Math.min(0.26, 0.9 / span)
      : Math.min(0.55, 2.5 / span),
    height: G.deck.roofTexels * TEXEL,
  };
}

/** Work in the clipped ship-local frame. Positive bow progress is renderer -Z.
 * Preserve the tile seam and transform the normal-map basis by the Jacobian. */
export function rakeBridgeGeometry(
  g: AuthoredPrimitive,
  profile: NonNullable<ReturnType<typeof bridgeRake>>,
  originX: number,
) {
  const { start, fraction, height } = profile;
  for (let i = 0; i < g.positions.length; i += 3) {
    const run = originX - g.positions[i + 2] - start;
    if (run <= 0) continue;
    const y = g.positions[i + 1];
    const f = fraction * Math.max(0, Math.min(1, y / height));
    const slope = y > 0 && y < height ? (fraction * run) / height : 0;
    g.positions[i + 2] += run * f;
    const j = Matrix.FromArray([
      1,
      0,
      0,
      0,
      0,
      1,
      slope,
      0,
      0,
      0,
      1 - f,
      0,
      0,
      0,
      0,
      1,
    ]);
    const t = (i / 3) * 4;
    const frame = transformSurfaceFrame(
      g.normals.slice(i, i + 3),
      g.tangents?.slice(t, t + 4),
      j,
    );
    g.normals.splice(i, 3, ...frame.normal);
    if (frame.tangent) g.tangents?.splice(t, 4, ...frame.tangent);
  }
  return g;
}
