import {
  G,
  TEXEL,
  placedTilePolygon,
  type Pt,
} from "@sidereal/content/construction-grammar";
import {
  fixtureSize,
  placeMount,
  placeMountTile,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { tileIndexAt, type CommandResult } from "./commands";
import { geometriesOf } from "./derive";
import type { ToolState } from "./keymap";
import { roomRectFromDrag, skylightCandidate } from "./snapping";
import { mirrorTile, sameTile } from "@sidereal/content/prefab-symmetry";
import {
  buttonGesture,
  buttonPlace,
  edgePlace,
  edgePreview,
  eraseStroke,
  mountPlace,
  mountPreview,
  mountTilePlace,
  mountTilePreview,
  paintStroke,
  roomDrag,
  skylightPlace,
  storagePlace,
  storagePreview,
  strokeTiles,
} from "./tool-actions";

type Doc = ShipPrefabDocumentV1;
export type SpatialEdit = {
  label: string;
  paths: Pt[][];
  result: CommandResult;
};

/** Intersect a Babylon ray with the selected construction plane. X is starboard and -Z is fore. */
export function planHit(
  origin: Pt,
  height: number,
  ray: {
    origin: { x: number; y: number; z: number };
    direction: { x: number; y: number; z: number };
  },
): Pt | null {
  const { origin: o, direction: d } = ray;
  if (Math.abs(d.y) < 1e-6) return null;
  const t = (height - o.y) / d.y;
  if (t < 0 || !Number.isFinite(t)) return null;
  const x = origin[0] - o.z - t * d.z,
    y = origin[1] - o.x - t * d.x;
  return Number.isFinite(x + y) ? [x, y] : null;
}

export function workingHeight(
  doc: Doc,
  tools: ToolState,
  mode: "flight" | "deck",
) {
  const volume = doc.volumes.find((v) => v.id === tools.volume);
  const roof =
    tools.tool === "skylight" ||
    tools.tool === "tile" ||
    (tools.tool === "mount" && tools.mountMode === "top") ||
    (mode === "flight" && ["hull", "erase", "select"].includes(tools.tool));
  return (
    TEXEL *
    ((volume?.deck ?? 0) * G.deck.pitchTexels +
      (roof && volume
        ? G.heightClasses[volume.height].z[1]
        : G.deck.floorTopTexels))
  );
}
const closed = (points: readonly Pt[]) => [...points, points[0]];
const rect = ([x, y, u, v]: readonly number[]) =>
  closed([
    [x, y],
    [u, y],
    [u, v],
    [x, v],
  ]);
const footprint = ([x, y]: Pt, [w, h]: Pt) => rect([x, y, x + w, y + h]);

/** Use the exact draft returned by the editor commands for both the hover and the commit. */
export function spatialEdit(
  doc: Doc,
  catalog: PrefabComponentCatalog,
  tools: ToolState,
  a: Pt,
  b: Pt = a,
): SpatialEdit | null {
  const paths: Pt[][] = [];
  const finish = (label: string, result: CommandResult): SpatialEdit => ({
    label,
    paths,
    result,
  });
  const mirror = (path: Pt[]) => {
    paths.push(path);
    if (tools.symmetry)
      paths.push(path.map(([x, y]) => [x, 2 * tools.centreline - y]));
  };
  switch (tools.tool) {
    case "select":
      return null;
    case "hull":
    case "erase": {
      const volume = doc.volumes.find((v) => v.id === tools.volume);
      if (!volume) return finish("Hull", { doc, error: "Choose a volume" });
      let result: CommandResult;
      if (tools.tool === "hull") {
        const tile = strokeTiles(tools, [b])[0];
        paths.push(closed(placedTilePolygon(tile)));
        if (tools.symmetry) {
          const twin = mirrorTile(tile, tools.centreline);
          if (!sameTile(tile, twin))
            paths.push(closed(placedTilePolygon(twin)));
        }
        result = paintStroke(doc, tools, [b]);
      } else {
        const i = tileIndexAt(volume, ...b);
        if (i < 0)
          return finish("Erase", {
            doc,
            error: "Point at a tile to remove it",
          });
        result = { doc: eraseStroke(doc, tools, [b]) };
        const kept = new Set(
          result.doc.volumes.find((v) => v.id === volume.id)!.tiles,
        );
        for (const t of volume.tiles)
          if (!kept.has(t)) paths.push(closed(placedTilePolygon(t)));
      }
      // A 3D rebuild needs one connected outline. A partial mirror would misrepresent the ghost.
      if (result.error) result = { doc, error: result.error };
      else if (
        volumeGeometry(result.doc.volumes.find((v) => v.id === volume.id)!)
          .islands > 1
      )
        result = { doc, error: "Join the hull along an edge" };
      return finish(
        tools.tool === "erase" ? "Erase tile" : "Place hull tile",
        result,
      );
    }
    case "room":
      mirror(rect(roomRectFromDrag(a, b)));
      return finish("Add room", roomDrag(doc, tools, a, b));
    case "edge": {
      const { seg } = edgePreview(doc, catalog, tools, a, b);
      mirror([seg.a, seg.b]);
      const result = edgePlace(doc, catalog, tools, a, b);
      return finish(result.label, result);
    }
    case "mount": {
      const { candidate, check } = mountPreview(doc, catalog, tools, b);
      const geoms = geometriesOf(doc);
      if (candidate)
        paths.push(
          rect(
            placeMount(
              { ...candidate, id: "ghost" },
              catalog.get(candidate.component),
              geoms,
              doc,
            ).rect,
          ),
        );
      if (check.mirrored)
        paths.push(
          rect(
            placeMount(
              check.mirrored,
              catalog.get(check.mirrored.component),
              geoms,
              doc,
            ).rect,
          ),
        );
      return finish("Fit component", mountPlace(doc, catalog, tools, b));
    }
    case "tile": {
      const { candidate } = mountTilePreview(doc, catalog, tools, b);
      paths.push(
        rect(
          placeMountTile({ ...candidate, id: "ghost" }, geometriesOf(doc)).rect,
        ),
      );
      return finish("Fit mount tile", mountTilePlace(doc, catalog, tools, b));
    }
    case "skylight": {
      const { at, size } = skylightCandidate(b, tools.skylight);
      mirror(footprint(at, size));
      return finish("Fit skylight", skylightPlace(doc, catalog, tools, b));
    }
    case "storage": {
      const { candidate } = storagePreview(doc, catalog, tools, b);
      paths.push(footprint(candidate.at, fixtureSize(candidate)));
      return finish("Place storage", storagePlace(doc, catalog, tools, b));
    }
    case "button": {
      const {
        at: [x, y],
      } = buttonGesture(b);
      paths.push(rect([x - 0.12, y - 0.12, x + 0.12, y + 0.12]));
      return finish("Place wall button", buttonPlace(doc, catalog, b));
    }
  }
}
