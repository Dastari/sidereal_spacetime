import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3, type Vector4 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";
import { stationChamber } from "@sidereal/sim/station-airlock";
import { afterEach, describe, expect, it } from "vitest";
import { RPG_BETA } from "../camera";
import { createStationDockingView } from "../station-docking";
import { bodiesFromStation } from "./space-openings";
import { createStationSurround } from "./surround";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const none: ReadonlySet<string> = new Set();

/** The arithmetic of the shader for one line of sight, with the values it was
 * given: does it show the sky, and how far off does the black begin? 0 is in
 * front of everything. */
function look(
  { mesh }: ReturnType<typeof createStationSurround>,
  dir: Vector3,
) {
  const { _vectors3, _vectors4, _vectors4Arrays } = mesh!
      .material as unknown as {
      _vectors3: { eye: Vector3 };
      _vectors4: { counts: Vector4 };
      _vectors4Arrays: Record<string, number[]>;
    },
    { eye } = _vectors3,
    { counts } = _vectors4,
    row = (name: string, i: number) =>
      _vectors4Arrays[name]!.slice(i * 4, i * 4 + 4) as [
        number,
        number,
        number,
        number,
      ];
  let leaves = -1,
    sky = false;
  for (let i = 0; i < counts.x; i++) {
    const [x, z, c, s] = row("roomPlace", i),
      [halfU, halfV, from, to] = row("roomSize", i),
      turn = (dx: number, dz: number) =>
        [dx * c + dz * s, dz * c - dx * s] as const,
      [pu, pv] = turn(eye.x - x, eye.z - z),
      [du, dv] = turn(dir.x, dir.z);
    let enter = 0,
      leave = Infinity;
    for (const [p, d, low, high] of [
      [pu, du, -halfU, halfU],
      [eye.y, dir.y, from, to],
      [pv, dv, -halfV, halfV],
    ] as const) {
      const ends = [(low - p) / (d || 1e-9), (high - p) / (d || 1e-9)];
      enter = Math.max(enter, Math.min(...ends));
      leave = Math.min(leave, Math.max(...ends));
    }
    const ground = (from + 0.3 - eye.y) / dir.y;
    if (
      dir.y < 0 &&
      ground > 0 &&
      Math.abs(pu + du * ground) < halfU - 0.6 &&
      Math.abs(pv + dv * ground) < halfV - 0.6
    )
      leave = Math.max(leave, ground - 0.65 / dir.y);
    if (leave > enter) leaves = Math.max(leaves, leave);
  }
  for (let i = 0; i < counts.y; i++) {
    const [ax, az, bx, bz] = row("openingEnds", i),
      [floor, , top] = row("openingSize", i),
      width = Math.hypot(bx - ax, bz - az),
      [ux, uz] = [(bx - ax) / width, (bz - az) / width],
      out = (x: number, z: number) => (z - az) * ux - (x - ax) * uz,
      along = (x: number, z: number) => (x - ax) * ux + (z - az) * uz,
      at = (t: number) => eye.add(dir.scale(t)),
      outward = dir.z * ux - dir.x * uz;
    if (outward > 0) {
      const t = -out(eye.x, eye.z) / outward,
        hit = at(t),
        u = along(hit.x, hit.z),
        last = at(leaves);
      if (
        t > 0 &&
        hit.y > floor &&
        hit.y < top &&
        u > 0 &&
        u < width &&
        out(last.x, last.z) < 1.2
      )
        sky = true;
    }
  }
  let under = 0;
  for (let i = 0; i < counts.w; i++) {
    const [x, z, outX, outZ] = row("shipPlace", i),
      [half, long, floor] = row("shipSize", i),
      ground = (floor - eye.y) / dir.y,
      at = eye.add(dir.scale(ground)),
      away = (at.x - x) * outX + (at.z - z) * outZ,
      side = Math.abs((at.z - z) * outX - (at.x - x) * outZ);
    if (half > 0 && dir.y < 0 && away > -5 && away < long && side < half)
      under = Math.max(under, ground - 5 / dir.y);
  }
  return { sky, black: Math.max(leaves, under), ships: under > 0 };
}

describe("what a player on the station sees of the outside, zoomed out", () => {
  const engine = new NullEngine();
  afterEach(() => engine.scenes.slice().forEach((scene) => scene.dispose()));
  function stand(deck: number, player: readonly [number, number]) {
    const scene = new Scene(engine),
      root = new TransformNode("station", scene),
      elevation = station.decks.get(deck)!.elevationM,
      camera = new ArcRotateCamera(
        "c",
        0,
        RPG_BETA,
        18 / Math.tan(0.25),
        new Vector3(player[0], elevation + 0.8, -player[1]),
        scene,
      ),
      surround = createStationSurround(scene),
      visible = visibleStationRooms(station, deck, ...player, none);
    return {
      scene,
      surround,
      visible,
      /** The camera stands this way from the player, in the station frame. */
      from(degrees: number) {
        camera.alpha = (-degrees * Math.PI) / 180;
        camera.computeWorldMatrix();
        surround.update(
          { station, visible, open: none },
          root,
          camera,
          Infinity,
        );
        return camera.globalPosition;
      },
      /** Lines of sight all over a wide picture. */
      *picture() {
        const forward = camera.target
            .subtract(camera.globalPosition)
            .normalize(),
          right = Vector3.Cross(Vector3.Up(), forward).normalize(),
          up = Vector3.Cross(forward, right);
        for (let v = -8; v <= 8; v++)
          for (let u = -20; u <= 20; u++)
            yield forward
              .add(right.scale((u / 20) * 0.255 * 2.4))
              .add(up.scale((v / 8) * 0.255))
              .normalize();
      },
    };
  }
  /** Where a line of sight goes out through a pane of the station, by the plan. */
  const throughGlass = (
    visible: ReadonlySet<string>,
    eye: Vector3,
    dir: Vector3,
  ) =>
    [...station.decks.values()].some(({ walls, elevationM }) =>
      walls.some(({ a, b, glass, rooms }) => {
        const room = rooms[0] ?? rooms[1];
        if (!glass || !room || !visible.has(room)) return false;
        const alongX = a[1] === b[1],
          t = alongX ? (-a[1] - eye.z) / dir.z : (a[0] - eye.x) / dir.x,
          hit = eye.add(dir.scale(t)),
          [u, from, to] = alongX ? [hit.x, a[0], b[0]] : [-hit.z, a[1], b[1]],
          before = eye.add(dir.scale(t - 0.3));
        return (
          t > 0 &&
          hit.y > elevationM &&
          hit.y < elevationM + station.plan.clearHeightM &&
          u > Math.min(from, to) &&
          u < Math.max(from, to) &&
          // From the room out, not from outside in.
          !!station.roomAt(2, before.x, -before.z)
        );
      }),
    );

  it("shows the sky at berth N1 through the panes only, from every side", () => {
    const { surround, visible, from, picture } = stand(2, [100, 134]),
      sky = new Map<number, number>();
    for (let degrees = 0; degrees < 360; degrees += 15) {
      const eye = from(degrees);
      let count = 0;
      for (const dir of picture())
        if (look(surround, dir).sky) {
          count++;
          expect(throughGlass(visible, eye, dir), `${degrees}: ${dir}`).toBe(
            true,
          );
        }
      sky.set(degrees, count);
    }
    // The glass is the north wall: seen from the south, cut low from the north.
    expect(sky.get(270)).toBeGreaterThan(20);
    expect(sky.get(90)).toBe(0);
    expect(surround.complete).toBe(false);
  });
  it("shows what lies in the channels of a hall, but nothing below its walls", () => {
    const { surround, visible, from } = stand(1, [74, 32]),
      room = station.rooms.get("recycle")!,
      floor = station.decks.get(room.deck)!.elevationM,
      [x0, y0, x1, y1] = room.rect;
    expect(visible.has("recycle")).toBe(true);
    for (const degrees of [0, 90, 180, 270]) {
      const eye = from(degrees),
        behind = (x: number, y: number, below: number) => {
          const way = new Vector3(x, floor - below, -y).subtract(eye);
          return look(surround, way.normalizeToNew()).black > way.length();
        };
      // The bottom of a channel is 0.62 m down.
      for (const [x, y] of [
        [74, 32],
        [x0 + 3, y0 + 3],
        [x1 - 3, y1 - 3],
      ] as const)
        expect(behind(x, y, 0.62), `${degrees}: ${x},${y}`).toBe(true);
      expect(behind(74, 32, 0.9), `${degrees}`).toBe(false);
    }
    // Under the wall that the camera looks over it stays black.
    const eye = from(270),
      way = new Vector3(74, floor - 0.5, 0.55 - y0).subtract(eye);
    expect(look(surround, way.normalizeToNew()).black).toBeLessThan(
      way.length(),
    );
  });
  it("draws no sky for glass that is cut low", () => {
    const { surround, from } = stand(2, [100, 134]);
    const live = () =>
      (surround.mesh!.material as unknown as { _vectors4: { counts: Vector4 } })
        ._vectors4.counts.y;
    from(90);
    expect(surround.openings.length).toBeGreaterThan(0);
    expect(live()).toBe(0);
    expect(surround.skyless).toBe(true);
    from(270);
    expect(live()).toBeGreaterThan(0);
    expect(surround.skyless).toBe(false);
    from(90);
    expect(live()).toBe(0);
  });
  it("hides a ship outside that is not docked, and the empty gates", () => {
    const { surround, from } = stand(2, [100, 134]);
    surround.berths([
      { berthId: "N1", phase: "assigned" },
      // Another room's ship, out of view.
      { berthId: "L1", phase: "docked" },
    ]);
    for (const degrees of [270, 0, 90, 180]) {
      const eye = from(degrees);
      for (const [x, y, z] of [
        [100, 143, 1],
        [100, 160, 4],
        [80, 165, 3],
        [134, 142, 1],
      ] as const) {
        const way = new Vector3(x, z, -y).subtract(eye),
          { sky, black } = look(surround, way.normalizeToNew());
        expect(sky || black < way.length(), `${degrees}: ${x},${y}`).toBe(true);
      }
    }
  });
  it("shows a docked ship over the wall, on black", () => {
    const { surround, from } = stand(2, [100, 134]);
    surround.berths([{ berthId: "N1", phase: "docked" }]);
    const eye = from(270),
      way = new Vector3(100, 3, -150).subtract(eye),
      { sky, black, ships } = look(surround, way.normalizeToNew());
    expect({ sky, ships }).toEqual({ sky: false, ships: true });
    expect(black).toBeGreaterThan(way.length());
    // Close to the gate, between two panes, nothing is missing of it.
    const gate = new Vector3(100, 2, -139).subtract(eye);
    expect(look(surround, gate.normalizeToNew()).black).toBeGreaterThan(
      gate.length(),
    );
  });
  it("shows the whole chamber of a hatch in use from every side, on black (#772)", () => {
    const { surround, from } = stand(2, [100, 134]),
      { halfM, endM } = stationChamber("collar");
    surround.berths([], [{ berthId: "N1" }]);
    for (const side of [0, 90, 180, 270]) {
      const eye = from(side);
      // Also the heads of the people in it, and the top of its outer door.
      for (const [x, height, out] of [
        [0, 0.1, 2],
        [0, 2.2, endM - 0.6],
        [-halfM, 2.8, endM],
        [halfM, 2.8, endM],
      ] as const) {
        const at = new Vector3(100 + x, height, -138 - out).subtract(eye),
          { black, sky } = look(surround, at.normalizeToNew());
        expect(black, `${side}: ${[x, height, out]}`).toBeGreaterThan(
          at.length(),
        );
        expect(sky).toBe(false);
      }
    }
  });
  it("is black in the first picture after boarding, its shader made before", () => {
    const scene = new Scene(engine),
      root = new TransformNode("station", scene),
      camera = new ArcRotateCamera("c", 1, 0.9, 20, Vector3.Zero(), scene),
      surround = createStationSurround(scene);
    surround.prepare();
    surround.prepare();
    expect(scene.meshes).toHaveLength(1);
    // While the rooms are being built nothing of it is drawn.
    surround.update(undefined, root, camera, 0.016);
    expect(surround.mesh!.isEnabled()).toBe(false);
    surround.update(
      { station, visible: new Set(["street"]), open: none },
      root,
      camera,
      Infinity,
    );
    expect(surround.mesh!.isEnabled()).toBe(true);
    expect(surround.complete).toBe(true);
  });
  it("shows space through the open mouth of a hangar", () => {
    const bay = station.rooms.get("pad-bay-P1")!.polygon,
      middle = [0, 1].map(
        (i) => bay.reduce((sum, p) => sum + p[i]!, 0) / bay.length,
      ) as [number, number],
      { surround, from, picture } = stand(2, middle);
    const seen = [0, 90, 180, 270].map((degrees) => {
      from(degrees);
      return [...picture()].filter((dir) => look(surround, dir).sky).length;
    });
    expect(Math.max(...seen)).toBeGreaterThan(5);
  });

  // The Arena itself and the rail of its upper storey.
  for (const [deck, player] of [
    [2, [140, 29]],
    [3, [118, 27]],
  ] as [number, [number, number]][])
    it(`hides all that stands outside the Arena, seen from deck ${deck}`, () => {
      const { scene, surround, visible, from } = stand(deck, player),
        docks = createStationDockingView(scene),
        elevation = station.decks.get(deck)!.elevationM;
      expect(visible.has("arena")).toBe(true);
      // Every gun and pylon, foot to top, and points all round the hall.
      const around = KEYSTONE_PLAN.outside!.flatMap(({ kind, at }) =>
        kind === "turret" || kind === "shield-pylon"
          ? [0, 2, 5].map((z) => [at[0], at[1], z] as const)
          : [],
      );
      for (let j = 0; j < 24; j++) {
        const angle = (j * Math.PI) / 12;
        around.push([144 + Math.cos(angle) * 45, 30 + Math.sin(angle) * 45, 3]);
      }
      const inRoom = [
        [player[0], player[1], elevation + 1],
        [118, 10, 0.5],
        [170, 50, 2],
      ] as const;
      for (let degrees = 0; degrees < 360; degrees += 22.5) {
        const eye = from(degrees),
          blackAt = ([x, y, z]: readonly [number, number, number]) => {
            const way = new Vector3(x, z, -y).subtract(eye);
            return {
              ...look(surround, way.normalizeToNew()),
              away: way.length(),
            };
          };
        for (const point of around) {
          const { black, away, sky } = blackAt(point);
          expect(sky).toBe(false);
          // In front of the hall from here: only leaving it out can hide it.
          if (black > away) continue;
          expect(black, `${degrees}: ${point}`).toBeLessThan(away);
        }
        for (const point of inRoom) {
          const { black, away } = blackAt(point);
          expect(black, `${degrees}: ${point}`).toBeGreaterThan(away);
        }
        docks.update(
          {
            revision: "r1",
            stationId: "k",
            plan: KEYSTONE_PLAN,
            pose: { x: 0, y: 0, heading: 0 },
            traffic: { taken: new Set(), closed: new Set() },
            ships: [],
            inside: true,
          },
          { x: 0, y: 0 },
          0,
          false,
          surround.complete ? "none" : "docked",
        );
        // Nothing at all of the outside is drawn, so nothing can be in front.
        expect(
          scene.meshes.filter((m) => m.isEnabled()).map(({ name }) => name),
        ).toEqual(["station-surround"]);
      }
    });
});

it("keeps rocks away from a player on the station, but for those far below", () => {
  const rock = (height: number, kind = "asteroid") => ({
    kind,
    height,
    radius: 3,
  });
  const [level, above, below, planet] = [
    rock(0),
    rock(30),
    rock(-20),
    rock(-1, "planet"),
  ];
  expect(bodiesFromStation([level, above, below, planet])).toEqual([
    below,
    planet,
  ]);
});
