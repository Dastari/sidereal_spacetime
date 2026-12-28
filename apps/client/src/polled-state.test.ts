import { expect, it } from "vitest";
import { pollChanges } from "./polled-state";

it("publishes a vault prompt again after the action clears it between polls", () => {
  const sent: boolean[] = [];
  const prompt = pollChanges<boolean>(false, (value) => sent.push(value));
  prompt(false);
  expect(sent).toEqual([]);
  prompt(true);
  expect(sent).toEqual([true]);
  prompt(true);
  prompt(false);
  prompt(true);
  expect(sent).toEqual([true, false, true]);
});

it("sends every change of screen, including leaving and returning to the same one", () => {
  const sent: string[] = [];
  const screen = pollChanges<string>("", (value) => sent.push(value));
  for (const panel of ["", "power", "power", "helm", "", "", "helm"])
    screen(panel);
  expect(sent).toEqual(["power", "helm", "", "helm"]);
});
