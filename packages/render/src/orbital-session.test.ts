import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { installSessionTemplate, sessionTemplate } from "./orbital-session";

const bytes = () =>
  Uint8Array.from(
    readFileSync(
      new URL(
        "../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
        import.meta.url,
      ),
    ),
  );
it("keeps draft content local to a client and releases it with that client", async () => {
  const canvas = {} as HTMLCanvasElement;
  const controller = new AbortController();
  await installSessionTemplate(
    canvas,
    [new File([bytes()], "orbital.kit.gz")],
    controller.signal,
  );
  const pack = sessionTemplate(canvas)!;
  expect(pack.gameplay).toBe(true);
  expect(pack.pieces.has("prop.props_workrooms.crate_yellow")).toBe(true);
  expect(pack.decor).toBeUndefined();
  expect(pack.services).toBeUndefined();
  expect(sessionTemplate({} as HTMLCanvasElement)).toBeUndefined();
  controller.abort();
  expect(sessionTemplate(canvas)).toBeUndefined();
});
it("cannot activate a pack after the canvas has been disposed", async () => {
  const canvas = {} as HTMLCanvasElement;
  const controller = new AbortController();
  const pending = installSessionTemplate(
    canvas,
    [new File([bytes()], "orbital.kit.gz")],
    controller.signal,
  );
  controller.abort();
  await pending;
  expect(sessionTemplate(canvas)).toBeUndefined();
});
