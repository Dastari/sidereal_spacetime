import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

const at = "scripts/art_library/station_furnish",
  python = (station: string, ...args: string[]) => {
    const { stdout, stderr, status } = spawnSync("python3", args, {
      cwd: at,
      encoding: "utf8",
      env: {
        ...process.env,
        FURNISH_STATION: station,
        PYTHONDONTWRITEBYTECODE: "1",
      },
    });
    return { status, said: stdout + stderr };
  };

// Whoever draws the rooms of a station anew must not get others than the game has.
it.each(["keystone", "nelcynda", "tumbe"])(
  "ships the rooms of %s as drawn, and every one passes the layout check",
  (station) => {
    const { status, said } = python(station, "dress.py", "--check");
    expect(status, said).toBe(0);
  },
  60_000,
);

it("refuses what nobody would build", () => {
  // The store has a counter in its south wall, 6 m wide at x 5, and glass in the west.
  const { said } = python(
    "nelcynda",
    "-c",
    `
import dress
def wrong(*many):
    placed = [(piece, x, y, z, turn, "") for piece, x, y, z, turn in many]
    return "; ".join(dress.clashes("store", placed, [{} for _ in many])[0])
print("way:", wrong(("shelf", 5.0, 0.6, 0, 180)))
print("cable:", wrong(("den.string.4", 5.0, 4.0, 0, 0)))
print("cable at a door:", wrong(("den.cables.3", 3.0, 0.32, 0, 180)))
print("two:", wrong(("shelf", 4.0, 5.0, 0, 0), ("shelf", 4.4, 5.1, 0, 0)))
print("sign:", wrong(("den.old.tools", 4.1, 7.79, 0, 0), ("den.pledge.3", 4.0, 7.0, 1, 0)))
print("fine:", wrong(("shelf", 4.0, 7.53, 0, 0)))
`,
  );
  const line = (name: string) =>
    said.split("\n").find((l) => l.startsWith(`${name}:`)) ?? said;
  expect(line("way")).toContain("the way through store--hall");
  expect(line("cable")).toContain("hangs on nothing");
  expect(line("cable at a door")).toContain("of store--hall");
  expect(line("two")).toContain("in each other");
  expect(line("sign")).toContain("is hidden behind");
  expect(line("fine")).toBe("fine: ");
});
