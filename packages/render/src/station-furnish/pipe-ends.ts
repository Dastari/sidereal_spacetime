import type { StationFurnishRow } from "@sidereal/content/station-furnish";
import type { Point3, StationSink } from "../station/geometry";

const RAD = Math.PI / 180;
/** Connection centres in the floor pipe kit (station_furnish/works.py).
 * Runs lie 45 cm off the floor. An elbow or tee branches to local south. */
export function pipeSockets([piece, x, y, z, turn]: StationFurnishRow) {
  const point = (u: number, v: number, side: number, up = 0.45) => {
    const c = Math.cos(turn * RAD),
      s = Math.sin(turn * RAD);
    return {
      at: [x + c * u - s * v, y + s * u + c * v, z + up] as Point3,
      turn: (turn + side) * RAD,
      vertical: up !== 0.45,
    };
  };
  const half = piece === "pipe.pump" ? 1 : 0.5;
  if (!piece.startsWith("pipe.")) return [];
  const ports = [point(-half, 0, 180)];
  if (piece === "pipe.riser") ports.push(point(0.1, 0, 0, 2.6));
  else if (piece !== "pipe.turn") ports.push(point(half, 0, 0));
  if (piece === "pipe.tee" || piece === "pipe.turn")
    ports.push(point(0, -0.5, -90));
  return ports;
}

export function pipeEnds(
  rows: readonly StationFurnishRow[],
  room?: string,
  plan?: string,
) {
  const all = rows.flatMap((row, index) =>
    pipeSockets(row).map((socket) => ({ ...socket, index })),
  );
  // The power plant feeds machines directly. Use short socket sleeves
  // there, and where a pump faces a tank in the same line.
  return all
    .filter(
      ({ index, at, turn }) =>
        !all.some(
          (other) =>
            other.index !== index &&
            Math.cos(other.turn - turn) < -0.999 &&
            at.every((x, i) => Math.abs(x - other.at[i]) < 0.001),
        ),
    )
    .map((end) => {
      const [x, y] = end.at,
        c = Math.cos(end.turn),
        s = Math.sin(end.turn);
      let sleeve = 0;
      if (room === "plant") {
        // The shorter station uses a reactor with a recessed inlet.
        const reactor = plan === "tumbe";
        sleeve =
          reactor && s > 0.99
            ? 0.24
            : c > 0.99
              ? 0.15
              : c < -0.99
                ? 0.11
                : 0.08;
      } else {
        for (const [piece, u, v] of rows) {
          if (piece !== "tank.2" && piece !== "tank.4") continue;
          const along = (u - x) * c + (v - y) * s,
            across = (u - x) * s - (v - y) * c;
          // The socket meets the tank shell below the wider steel hoop.
          const radius = piece === "tank.2" ? 0.86 : 1.82;
          if (along <= 0 || Math.abs(across) >= radius) continue;
          const gap = along - Math.sqrt(radius ** 2 - across ** 2);
          if (gap > 0 && gap < 0.4) sleeve = Math.max(0.04, gap + 0.015);
        }
      }
      return { ...end, sleeve };
    });
}

/** A pipe goes down through a service box when its next section is below
 * the floor. No new pipe across a gap people can walk through. */
export function drawPipeEnd(
  sink: StationSink,
  { at, turn, vertical, sleeve }: ReturnType<typeof pipeEnds>[number],
) {
  const part = sink.at(...at, turn);
  if (vertical) {
    // Flanged pressure relief head on the open top.
    part.drum("metal", [0, 0, 0], 0.19, 0.07, { sides: 14 });
    part.drum("dark", [0, 0, 0.07], 0.12, 0.09);
    part.drum("accent", [0, 0, 0.16], 0.2, 0.08, { topRadius: 0.15 });
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      part.drum(
        "trim",
        [0.154 * Math.cos(a), 0.154 * Math.sin(a), 0.07],
        0.018,
        0.024,
        { sides: 6 },
      );
    }
    return;
  }
  if (sleeve) {
    part.box("trim", [0, -0.16, -0.16], [0.035, 0.16, 0.16]);
    part.box("metal", [0.035, -0.12, -0.12], [sleeve, 0.12, 0.12]);
    return;
  }
  part.box("dark", [0, -0.195, -0.45], [0.24, 0.195, -0.38]);
  part.box("metal", [0.02, -0.17, -0.38], [0.22, 0.17, 0.18]);
  part.box("trim", [0, -0.18, -0.18], [0.02, 0.18, 0.18]);
  part.box("dark", [0, -0.18, 0.18], [0.225, 0.18, 0.21]);
  part.box("accent", [0.065, -0.14, 0.21], [0.17, 0.14, 0.225]);
  for (const y of [-0.12, 0.12])
    for (const z of [-0.28, 0.08])
      part.box(
        "trim",
        [0.22, y - 0.018, z - 0.018],
        [0.232, y + 0.018, z + 0.018],
      );
}
