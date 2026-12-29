import { afterEach, expect, it, vi } from "vitest";
import { entryGrid } from "./entry-grid";

afterEach(() => vi.unstubAllGlobals());

function fixture(fail = false) {
  const context = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  const createElement = () => ({
    style: {},
    hidden: false,
    remove: vi.fn(),
    setAttribute: vi.fn(),
    getContext: () => context,
    transferControlToOffscreen: vi.fn(() => {
      if (fail) throw Error("unsupported");
      return {};
    }),
  });
  const worker = { postMessage: vi.fn(), terminate: vi.fn() };
  const start = vi.fn();
  vi.stubGlobal("document", { createElement });
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        start();
        return worker;
      }
    },
  );
  const canvas = {
    width: 640,
    height: 360,
    style: { zIndex: "10" },
    before: vi.fn(),
    after: vi.fn(),
  };
  const view = entryGrid(canvas as unknown as HTMLCanvasElement);
  return { canvas, view, worker, start };
}

it("parks the transferred layers on entry and resumes them without a new worker", () => {
  const { canvas, view, worker, start } = fixture();
  const [field] = canvas.before.mock.calls[0]!;
  view.draw(false, true);
  expect(start).not.toHaveBeenCalled();
  view.draw(true, true);
  const [lights] = canvas.before.mock.calls[1]!;
  const [bar] = canvas.after.mock.calls[0]!;
  const calls = worker.postMessage.mock.calls.length;
  view.draw(true, true);
  expect(worker.postMessage).toHaveBeenCalledTimes(calls);
  expect(lights.transferControlToOffscreen).toHaveBeenCalledOnce();
  expect(bar.transferControlToOffscreen).toHaveBeenCalledOnce();
  canvas.width = 720;
  view.draw(true, true);
  expect(worker.postMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({ w: 720 }),
  );
  view.light({ x: 5, y: 10, w: 200, h: 12 }, 1, 64);
  expect(bar.hidden).toBe(false);
  view.hide();
  expect(field.hidden && lights.hidden && bar.hidden).toBe(true);
  expect(worker.postMessage).toHaveBeenLastCalledWith({ pause: true });
  const paused = worker.postMessage.mock.calls.length;
  view.hide();
  expect(worker.postMessage).toHaveBeenCalledTimes(paused);
  expect(worker.terminate).not.toHaveBeenCalled();
  view.draw(true, true);
  expect(lights.hidden).toBe(false);
  expect(worker.postMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({ w: 720 }),
  );
  expect(start).toHaveBeenCalledOnce();
  view.draw(false, true);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(bar.remove).toHaveBeenCalledOnce();
  expect(lights.remove).toHaveBeenCalledOnce();
  expect(field.hidden).toBe(false);
  view.draw(true, false);
  expect(start).toHaveBeenCalledTimes(2);
  view.hide();
  expect(field.hidden).toBe(true);
  expect(worker.terminate).toHaveBeenCalledOnce();
  view.dispose();
  expect(worker.terminate).toHaveBeenCalledTimes(2);
});
it("leaves the static sky intact if transferring to an offscreen canvas fails", () => {
  const { canvas, view, worker, start } = fixture(true);
  const [field] = canvas.before.mock.calls[0]!;
  view.draw(true, true);
  view.draw(true, true);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  expect(field.hidden).toBe(false);
  expect(field.width).toBe(640);
  view.dispose();
});
