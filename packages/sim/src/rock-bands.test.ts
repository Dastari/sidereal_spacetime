import { expect, test } from "vitest";
import { MAPPED_FIELDS } from "@sidereal/content/mapped-fields";
import { fieldRocksInCell, fieldWorldBounds } from "./asteroid-fields";
import { ROCK_BANDS, reachToRock, rockBand, settledHeight } from "./rock-bands";

test("every rock of a field lies on the plane or clear of every hull, and a laser reaches it", () => {
  const { hullM, clearM } = ROCK_BANDS;
  for (const { fields } of MAPPED_FIELDS)
    for (const field of fields) {
      const { minX, maxX, minY, maxY } = fieldWorldBounds(field),
        count = { plane: 0, below: 0, above: 0, far: 0 };
      for (let x = Math.floor(minX / 400); x <= maxX / 400; x++)
        for (let y = Math.floor(minY / 400); y <= maxY / 400; y++)
          for (const rock of fieldRocksInCell(field, undefined, x, y, {
            systemId: "",
          })) {
            const height = settledHeight(rock.height, rock.radius);
            count[rockBand(height, rock.radius)]++;
            if (height)
              expect(Math.abs(height) - rock.radius).toBeGreaterThanOrEqual(
                hullM + clearM - 1e-9,
              );
            // Told twice, it stays where it is.
            expect(settledHeight(height, rock.radius)).toBe(height);
            // It is not moved further than it has to be.
            expect(Math.abs(height - rock.height)).toBeLessThan(
              0.75 * rock.radius + hullM + 1e-9,
            );
          }
      expect(count.far, field.name).toBe(0);
      expect(count.plane, field.name).toBeGreaterThan(count.below);
      // More to fly over than to fly under: a rock above hides the ship.
      expect(count.above, field.name).toBeLessThanOrEqual(count.below);
    }
});
test("the way of a laser counts up and down as well", () => {
  const rock = { x: 30, y: 40, height: -120, radius: 10 };
  expect(reachToRock({ x: 0, y: 0 }, rock)).toBe(120);
  expect(reachToRock({ x: 0, y: 0 }, { ...rock, height: 0 })).toBe(40);
});
