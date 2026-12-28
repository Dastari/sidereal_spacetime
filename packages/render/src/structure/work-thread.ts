import { buildStructure } from "@sidereal/sim/structure/build";
import { shipBuffers } from "./ship-buffers";
import {
  indexSurface,
  locate,
  type SurfaceMesh,
} from "../prefab-ship/hole-surface";
import { buildPlate } from "../prefab-ship/room-plate";
import type { Message } from "./work";

const fixed = new Map<number, SurfaceMesh>();
self.onmessage = ({ data: { id, request } }: MessageEvent<Message>) => {
  if (request.kind === "plan") {
    postMessage({ id, value: { built: buildStructure(request.input) } });
    return;
  }
  if (request.kind === "ship") {
    const ship = shipBuffers(request.task);
    const transfer: Transferable[] = [];
    for (const p of ship.parts.values()) {
      transfer.push(
        p.positions.buffer,
        p.normals.buffer,
        p.uvs.buffer,
        p.indices.buffer,
        p.shades.buffer,
      );
      if (p.weights) transfer.push(p.weights.buffer);
    }
    postMessage({ id, value: { ship } }, { transfer });
    return;
  }
  if (request.kind === "room") {
    const plate = buildPlate(request.room);
    postMessage(
      { id, value: { plate } },
      {
        transfer: [
          plate.positions.buffer,
          plate.indices.buffer,
          plate.inside.buffer,
        ],
      },
    );
    return;
  }
  const meshes = request.probe.meshes.map((mesh) => {
    if (!("ref" in mesh)) return mesh;
    if (mesh.source)
      fixed.set(mesh.ref, {
        ...mesh.source,
        blocks: indexSurface(mesh.source),
      });
    const source = fixed.get(mesh.ref);
    if (!source) throw Error("Missing structure buffer");
    return { ...source, matrix: mesh.matrix };
  });
  for (const ref of request.drop) fixed.delete(ref);
  const work = locate({ ...request.probe, meshes });
  let next = work.next();
  while (!next.done) next = work.next();
  postMessage({ id, value: { spot: next.value } });
};
