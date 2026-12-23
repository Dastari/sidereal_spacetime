import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { roomIcon } from "@sidereal/content/station-sign-icons";
import { stationSigns } from "@sidereal/content/station-wayfinding";
import { FACING_DIR, stationFloor } from "@sidereal/sim/station-floor-signs";
import { overheadBox, SIGN_LEAN } from "@sidereal/sim/station-sign-shadow";
import type { SignAtlas } from "./atlas";
import { floorPrint, floorRuns } from "./floor";
import {
  boardFacings,
  frontFacing,
  overheadSign,
  signHides,
  type SignCover,
} from "./overhead";
import { SignQuads } from "./quads";

const cover: SignCover = { at: [10, 10], facing: 0, width: 8, height: 2 };

const south: [number, number] = [0, -1];
it("gives way only to people it really hides from the camera", () => {
  // In front of it, right under it, behind it, and far behind.
  expect(signHides(cover, [10, 8], south)).toBe(false);
  expect(signHides(cover, [10, 10.5], south)).toBe(false);
  expect(signHides(cover, [10, 13], south)).toBe(true);
  expect(signHides(cover, [10, 18], south)).toBe(false);
  // Beside it.
  expect(signHides(cover, [16, 13], south)).toBe(false);
});
it("stays where it is and hides others when the camera goes round", () => {
  // From the north it hides who stands south of it.
  expect(signHides(cover, [10, 7], [0, 1])).toBe(true);
  expect(signHides(cover, [10, 13], [0, 1])).toBe(false);
  // From its end it is a narrow strip.
  expect(signHides(cover, [15, 10], [-1, 0])).toBe(true);
  expect(signHides(cover, [15, 11], [-1, 0])).toBe(false);
  // From a corner.
  const c = Math.SQRT1_2;
  expect(signHides(cover, [12, 12], [-c, -c])).toBe(true);
});

it("gives a standing board two faces, and a rack one", () => {
  expect(boardFacings(0)).toEqual([0, 2]);
  expect(boardFacings(90)).toEqual([3, 1]);
  expect(frontFacing(180)).toBe(2);
  expect(frontFacing(270)).toBe(1);
});

it("points every arrow the right way on both sides of a hanging sign", () => {
  const plain = [0, 0, 1, 1] as [number, number, number, number],
    marked = [0, 0, 0.5, 0.5] as [number, number, number, number];
  const atlas: SignAtlas = {
    icon: () => plain,
    mark: (name) => (name === "arrow" ? marked : plain),
    glyph: () => undefined,
    cap: () => 0.7,
  };
  const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
  const goal = ({ to }: { to: object }) => JSON.stringify(to);
  const boards = stationSigns(plan).flatMap((s) =>
    s.second ? [s, s.second] : [s],
  );
  for (const sign of boards) {
    const [one, two] = sign.across;
    expect((one - two + 4) % 4, sign.id).toBe(2);
    // The same place lies the same way in the station, whichever side is read.
    const world = (facing: 0 | 1 | 2 | 3, arrow: number) =>
      (facing * 2 + arrow) % 8;
    for (const row of sign.faces[one].rows) {
      const like = sign.faces[two].rows.find((r) => goal(r) === goal(row));
      if (like)
        expect(world(two, like.arrow), `${sign.id} ${row.name}`).toBe(
          world(one, row.arrow),
        );
    }
    const out = new SignQuads(atlas);
    overheadSign(
      out,
      sign,
      rooms.get(sign.room)!.rect,
      0,
      "#ffffff",
      () => "medical",
      undefined,
    );
    for (const facing of sign.across) {
      const [fx, fy] = FACING_DIR[facing]!;
      const wanted = new Set(sign.faces[facing].rows.map((r) => r.arrow)),
        seen = new Set<number>();
      for (let q = 0; q < out.positions.length / 12; q++) {
        if (out.uvs[q * 8 + 2] !== 0.5) continue;
        const at = (v: number) => {
          const i = (q * 4 + v) * 3;
          return [
            out.positions[i]!,
            -out.positions[i + 2]!,
            out.positions[i + 1]!,
          ] as const;
        };
        // The side of the sign this arrow is on looks at its reader.
        if (out.normals[q * 12]! * fx - out.normals[q * 12 + 2]! * fy > 0)
          continue;
        const [a, d] = [at(0), at(3)],
          up = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const;
        const right = up[0] * fy - up[1] * fx,
          high = up[2] / Math.cos(SIGN_LEAN);
        const turn = Math.round((Math.atan2(right, high) / Math.PI) * 4);
        seen.add((turn + 8) % 8);
      }
      expect([...seen].sort(), `${sign.id} ${facing}`).toEqual(
        [...wanted].sort(),
      );
    }
  }
});

it("can read a Market Row sign from every camera direction", () => {
  const { rect } = plan.rooms.find((r) => r.id === "promw")!;
  const signs = stationSigns(plan).filter((s) => s.room === "promw");
  expect(signs.length).toBeGreaterThan(1);
  for (const sign of signs) {
    expect(sign.second, sign.id).toBeDefined();
    const boards = [sign, sign.second!].map((s) => ({
      sign: s,
      ...overheadBox(s, rect),
    }));
    for (let turn = 0; turn < 24; turn++) {
      const a = (turn * Math.PI) / 12,
        // Over the floor, from the sign to the camera.
        to = [-Math.sin(a), -Math.cos(a)] as [number, number];
      const readable = boards.map(({ at, width, height, sides }, i) => {
        const other = boards[1 - i]!;
        const front = Math.max(
          ...sides.map(({ facing }) => {
            const [fx, fy] = FACING_DIR[facing]!;
            return -(fx * to[0] + fy * to[1]);
          }),
        );
        // Is any part of it behind the other board, for the camera?
        const axis = sides[0]!.facing % 2;
        let covered = false;
        for (const s of [-0.5, -0.25, 0, 0.25, 0.5])
          for (const h of [0, 0.5, 1]) {
            const p: [number, number] = [...at];
            p[axis] += s * width;
            const o = other.sides[0]!.facing % 2,
              n = 1 - o;
            if (Math.abs(to[n]!) < 1e-6) continue;
            const away = (other.at[n]! - p[n]!) / to[n]!;
            if (away <= 0) continue;
            const across = p[o]! + to[o]! * away - other.at[o]!,
              rise = h * height + away * Math.SQRT1_2;
            if (Math.abs(across) < other.width / 2 && rise < other.height)
              covered = true;
          }
        return front > 0.7 && !covered;
      });
      expect(readable.some(Boolean), `${sign.id} at ${turn * 15}`).toBe(true);
      // Straight on, both are whole: one is read, one is seen from its end.
      if (turn % 6 === 0)
        expect(readable.filter(Boolean).length, sign.id).toBe(1);
    }
  }
  // Those in one street are no crowd.
  const seconds = signs.map((s) => s.second!.at[0]).sort((a, b) => a - b);
  for (let i = 1; i < seconds.length; i++)
    expect(seconds[i]! - seconds[i - 1]!).toBeGreaterThan(15);
});

it("shows the approved medical mark and no cross or plus anywhere", () => {
  const drawn: string[] = [];
  const uv = [0, 0, 1, 1] as [number, number, number, number];
  const atlas: SignAtlas = {
    icon: (name) => (drawn.push(`icon ${name}`), uv),
    mark: (name) => (drawn.push(`mark ${name}`), uv),
    glyph: (_, char) => (
      drawn.push(`letter ${char}`),
      { uv, x: 0, y: 0, w: 0.5, h: 1, advance: 0.5 }
    ),
    cap: () => 0.7,
  };
  const out = new SignQuads(atlas);
  const { frames, prints, runs } = stationFloor(plan);
  for (const print of prints) floorPrint(out, print, 0);
  floorRuns(out, runs, 0);
  const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
  for (const sign of stationSigns(plan))
    overheadSign(
      out,
      sign,
      rooms.get(sign.room)!.rect,
      0,
      "#ffffff",
      (id) => roomIcon(rooms.get(id)!),
      frames.get(sign.id),
    );
  expect(drawn).toContain("mark medical");
  expect(drawn).not.toContain("letter +");
  expect(drawn.filter((d) => /cross|plus/.test(d))).toEqual([]);
});
