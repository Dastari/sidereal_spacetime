import { expect, test } from "vitest";
import { Uuid } from "spacetimedb";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";

test(
  "characters made in the same microsecond draw the same random numbers and still get their own ids (#557)",
  { timeout: 60_000 },
  () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab();
    const drawn: number[] = [];
    for (const name of ["One", "Two", "Three"]) {
      const session = w.connectDevPlayer(`same-moment-${name}`);
      // The server seeds each call with its timestamp, so every call of one microsecond
      // draws this same list. The harness seeds only once.
      let ids = 0;
      const newUuidV4 = () => {
        const bytes = new Uint8Array(16);
        new DataView(bytes.buffer).setUint32(0, ++ids);
        return Uuid.fromRandomBytesV4(bytes);
      };
      w.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.enterLab(
          new Proxy(ctx, {
            get: (from, key) => {
              if (key === "newUuidV4") return newUuidV4;
              const value: unknown = Reflect.get(from, key, from);
              return typeof value === "function" ? value.bind(from) : value;
            },
          }),
          { name: `${name} Person` },
        ),
      );
      drawn.push(ids);
    }
    const { db } = w.harness;
    expect(db.character.count()).toBe(3n);
    expect(new Set([...db.character.iter()].map((c) => c.shipId)).size).toBe(3);
    // One character needs far fewer ids than the next one skips.
    expect(drawn[0]).toBeLessThan(512);
    expect(drawn[1]).toBe(drawn[0]! + 1025);
  },
);
