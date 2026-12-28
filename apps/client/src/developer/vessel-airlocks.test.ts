import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { PaletteCommand } from "@sidereal/canvas-ui/kit";
import { expect, test, vi } from "vitest";
import { chooseAirlock } from "./vessel-airlocks";

test("choose a button action or a decimal stage duration directly", () => {
  let rows: readonly PaletteCommand[] = [];
  const commit = vi.fn();
  const start = () =>
    chooseAirlock(
      WREN_PLAN,
      defaultPrefabComponentCatalog(),
      (_, options) => {
        rows = options;
      },
      commit,
    );
  const pick = (label: string) =>
    rows.find((r) => r.label.startsWith(label))!.run();
  start();
  pick("Airlock 1");
  pick("Button 1");
  pick("Open outside");
  expect(commit).toHaveBeenCalledWith(
    expect.objectContaining({ do: "airlock-button", signal: "open_outer" }),
  );
  start();
  pick("Airlock 1");
  pick("Stage duration");
  pick("7 s");
  pick("7.5 s");
  expect(commit).toHaveBeenCalledWith(
    expect.objectContaining({ do: "airlock-doors", cycleS: 7.5 }),
  );
});
