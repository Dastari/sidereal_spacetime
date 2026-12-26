import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { SHIP_STRUTS } from "@sidereal/content/ship-landing";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { placeMount, volumeGeometry } from "@sidereal/content/ship-prefab";
import { buildStructure } from "./build";
import { structureOfShip } from "./from-ship";
import {
  groundUnder,
  settle,
  stairsOf,
  stairsPieces,
  stairsPose,
  STRUTS,
  strutPieces,
  strutPose,
  type MovingPiece,
  type PiecePose,
  type StrutSize,
} from "./landing";
import { SNUB_FIGHTERS } from "@sidereal/content/prefabs/snub-fighters";
import { FIGHTER_MODULES, withFighterModule } from "../fighter-modules";
import { editVessel, NEW_SHIP_PROFILE } from "../vessel-edit";
import { strutPlaces } from "./landing-places";
import { corner, layerBounds, layerErrors, TEXELS, toPlan } from "./layers";
import { holds } from "./outline";

const catalog = defaultPrefabComponentCatalog(),
  ship = (id: string) => structureOfShip(prefabById(id)!, catalog),
  /** Lowest point of a piece where it is, texels. */
  lowest = ({ layers }: MovingPiece, { at, x, y, z }: PiecePose) =>
    Math.min(
      ...layers.flatMap((l) =>
        l.points.flatMap((p) =>
          [l.from, l.to].map((t) => {
            const [a, b, c] = corner(l.axis, p, t);
            return at[2] + a * x[2] + b * y[2] + c * z[2];
          }),
        ),
      ),
    ),
  under = (pieces: MovingPiece[], poses: Record<string, PiecePose>) =>
    Math.min(
      ...pieces.flatMap((piece) =>
        poses[piece.name] ? [lowest(piece, poses[piece.name]!)] : [],
      ),
    );

describe("struts and stairs", () => {
  it("every piece can be built", () => {
    for (const size of ["S", "M", "L"] as const)
      for (const { name, layers } of strutPieces(size))
        expect(layerErrors(layers), `${size} ${name}`).toEqual([]);
    for (const steep of [true, false])
      for (const { name, layers } of stairsPieces(steep))
        expect(layerErrors(layers), name).toEqual([]);
  });
  it("feet stand on the ground, and nothing goes through it on the way", () => {
    for (const size of ["S", "M", "L"] as StrutSize[]) {
      const { ground, travel } = STRUTS[size],
        pieces = strutPieces(size);
      expect(under(pieces, strutPose(size, 1, 1))).toBeCloseTo(ground, 5);
      // Without weight they reach further down: the hull is that much higher.
      expect(under(pieces, strutPose(size, 1, 0))).toBeCloseTo(
        ground - travel,
        5,
      );
      for (let out = 0; out < 1; out += 0.05)
        expect(
          under(pieces, strutPose(size, out, 0)),
          `${size} ${out}`,
        ).toBeGreaterThan(ground - travel - 0.01);
    }
  });
  it("stairs end on the ground with steps of one height", () => {
    for (const steep of [true, false]) {
      const { ground, top, steps } = stairsOf(steep),
        down = stairsPose(steep, 1),
        heights = [
          top,
          ...Array.from(
            { length: steps - 1 },
            (_, k) => down[`step${k + 1}`]!.at[2],
          ),
          ground,
        ];
      for (let k = 1; k < heights.length; k++)
        expect(heights[k - 1]! - heights[k]!).toBeCloseTo(
          (top - ground) / steps,
          5,
        );
      expect(Math.abs(under(stairsPieces(steep), down) - ground)).toBeLessThan(
        3,
      );
      // Under way they stay level, and off the ground.
      for (let out = 0; out < 1; out += 0.1) {
        const pose = stairsPose(steep, out);
        expect(pose.step1!.z).toEqual([0, 0, 1]);
        expect(under(stairsPieces(steep), pose)).toBeGreaterThan(ground - 3);
      }
    }
  });
  it("the ship comes to rest on them", () => {
    expect(settle(0)).toBe(0);
    expect(settle(3)).toBeCloseTo(1, 3);
    // It swings a little, not much.
    const most = Math.max(
      ...Array.from({ length: 60 }, (_, i) => settle(i / 20)),
    );
    expect(most).toBeGreaterThan(1.03);
    expect(most).toBeLessThan(1.3);
  });
  it("each ship stands on three points or more, clear of doors and machines", () => {
    for (const [id, places] of Object.entries(SHIP_STRUTS)) {
      const input = ship(id),
        doors = input.mounts.filter(({ door }) => door),
        xs = input.volumes.flatMap(({ outline }) => outline.map((p) => p[0])),
        middle = (Math.min(...xs) + Math.max(...xs)) / 2,
        doc = prefabById(id)!,
        hulls = doc.volumes.map(volumeGeometry),
        // Only what hangs lower than the hull can meet a strut.
        low = doc.mounts
          .filter(({ attach }) => attach === "face")
          .map((m) => placeMount(m, catalog.get(m.component)!, hulls, doc))
          .filter(({ z }) => z[0] < 0);
      expect(places.length, id).toBeGreaterThanOrEqual(3);
      expect(input.stairs, id).toHaveLength(1);
      // Moving leaves are not drawn with the hull; the shut doors are.
      const shut = buildStructure(input).layers.filter(({ part }) =>
        part.startsWith("gear."),
      );
      expect(layerErrors(shut), id).toEqual([]);
      expect(
        shut.filter(
          ({ part, role }) => part === "gear.door" && role !== "leaf",
        ),
        id,
      ).toHaveLength(places.length * 3 + 1);
      expect(Math.min(...places.map(([, x]) => x)), id).toBeLessThan(middle);
      expect(Math.max(...places.map(([, x]) => x)), id).toBeGreaterThan(middle);
      for (const { size, frame } of input.struts!) {
        const [ix, iy] = toPlan(frame, 0, 6),
          [ox, oy] = toPlan(frame, 0, STRUTS[size].out);
        const over = (x: number, y: number) =>
          input.volumes.some(
            ({ outline, z }) => z[0] < 10 && holds(outline, x, y),
          );
        expect(over(ix, iy), `${id} ${frame.x} is under the ship`).toBe(true);
        expect(over(ox, oy), `${id} ${frame.x} foot shows`).toBe(false);
        for (const { rect } of low)
          for (const along of [-1, 0, 1])
            for (const out of [0, STRUTS[size].out]) {
              const [x, y] = toPlan(frame, along * STRUTS[size].half, out);
              expect(
                x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3],
                `${id} ${frame.x} is in a machine`,
              ).toBe(false);
            }
        for (const { at, cells } of doors) {
          const dx = at[0] - frame.x,
            dy = at[1] - frame.y,
            along = dx * Math.cos(frame.turn) + dy * Math.sin(frame.turn),
            off = dy * Math.cos(frame.turn) - dx * Math.sin(frame.turn);
          if (Math.abs(off) < 0.1)
            expect(Math.abs(along), `${id} ${frame.x}`).toBeGreaterThan(
              cells[0] / 2 + STRUTS[size].half / TEXELS,
            );
        }
      }
      // A changed hull asks the rule: it finds places as good for the same ship.
      expect(strutPlaces(input).length, id).toBe(places.length);
    }
    expect(groundUnder(true)).toBeGreaterThan(groundUnder(false));
  });
  it("a changed hull stands on its new edge, and one that kept its edge on its old struts", () => {
    const id = "ind.m.mule-plan",
      /** Some tiles are taken by what stands on them: those stay as they are. */
      wider = (rows: number[], length: number) =>
        rows
          .flatMap((y) =>
            Array.from({ length }, (_, x): [number, number] => [x + 3, y]),
          )
          .reduce((doc, cell) => {
            const made = editVessel(doc, [{ do: "hull-add", cell }], {
              catalog,
              profile: NEW_SHIP_PROFILE,
            });
            return made.ok ? made.document : doc;
          }, prefabById(id)!),
      input = structureOfShip(wider([-6, -7, -8, -9, 5, 6, 7, 8], 15), catalog);
    expect(input.struts!.length).toBeGreaterThanOrEqual(3);
    expect(input.struts).not.toEqual(ship(id).struts);
    for (const { frame } of input.struts!) {
      const over = (across: number) =>
        input.volumes.some(({ outline }) =>
          holds(outline, ...toPlan(frame, 0, across)),
        );
      expect([over(6), over(-6)], `${frame.x},${frame.y}`).toEqual([
        true,
        false,
      ]);
    }
    expect(structureOfShip(wider([8], 9), catalog).struts).toEqual(
      ship(id).struts,
    );
  });
  it("a fighter stands level on its struts with every nose and wing", () => {
    for (const { id } of SNUB_FIGHTERS)
      for (const nose of Object.keys(FIGHTER_MODULES.nose))
        for (const wings of Object.keys(FIGHTER_MODULES.wings)) {
          let doc = prefabById(id)!;
          for (const [slot, to] of [
            ["nose", nose],
            ["wings", wings],
          ] as const) {
            const made = withFighterModule(doc, { slot, to, id: "m" });
            if (typeof made !== "string") doc = made;
          }
          const input = structureOfShip(doc, catalog),
            at = input.struts!.map(({ frame }) => frame),
            name = `${id} ${nose} ${wings}`;
          expect(at.length, name).toBeGreaterThanOrEqual(3);
          expect(Math.abs(at[0]!.x - at[1]!.x), name).toBeLessThan(0.1);
          if (at[3])
            expect(Math.abs(at[2]!.x - at[3].x), name).toBeLessThan(0.1);
          expect(input.stairs, name).toHaveLength(1);
        }
  });
  it("shut doors pass over the sill of a hangar", () => {
    const { pieces } = JSON.parse(
        readFileSync(
          new URL(
            "../../../../scripts/art_library/station_kit/pieces.json",
            import.meta.url,
          ),
          "utf8",
        ),
      ) as { pieces: { id: string; bounds: [number[], number[]] }[] },
      sill = pieces.find(({ id }) => id === "facade.channel.sill.1.1")!
        .bounds[1][2]!;
    for (const id of Object.keys(SHIP_STRUTS))
      for (const layer of buildStructure(ship(id)).layers)
        if (layer.part.startsWith("gear."))
          expect(
            layerBounds(layer).low[2]! / TEXELS,
            `${id} ${layer.part}`,
          ).toBeGreaterThan(sill);
  });
});
