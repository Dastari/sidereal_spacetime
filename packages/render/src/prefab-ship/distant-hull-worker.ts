import {
  bakeHull,
  joinPaint,
  type PaintBatch,
  type HullSurface,
} from "./distant-hull";
self.onmessage = ({ data }: MessageEvent<HullSurface | PaintBatch[]>) => {
  const hull = bakeHull(Array.isArray(data) ? joinPaint(data) : data);
  self.postMessage(hull, {
    transfer: hull
      ? [
          hull.positions.buffer,
          hull.normals.buffer,
          hull.uvs.buffer,
          hull.indices.buffer,
          hull.pixels.buffer,
          ...(hull.far
            ? [
                hull.far.positions.buffer,
                hull.far.normals.buffer,
                hull.far.indices.buffer,
              ]
            : []),
        ]
      : [],
  });
};
