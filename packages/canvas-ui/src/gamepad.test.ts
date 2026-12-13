import { afterEach, expect, it, vi } from "vitest";
import { controllerCommand, createPadInput, padKey } from "./gamepad";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("maps standard inputs to UI navigation and respects the left stick dead zone", () => {
  const buttons = Array.from({ length: 16 }, () => ({
    pressed: false,
    touched: false,
    value: 0,
  }));
  expect(controllerCommand({ buttons, axes: [0.25, 0.3] })).toBeUndefined();
  expect(controllerCommand({ buttons, axes: [0.8, -0.95] })).toBe("up");
  buttons[0].pressed = true;
  expect(controllerCommand({ buttons, axes: [0.8, -0.95] })).toBe("confirm");
  expect(padKey("confirm", "button", false)).toEqual({ code: "Tab" });
  expect(padKey("confirm", "button", true)).toEqual({ code: "Enter" });
  expect(padKey("left", "slider", true)).toEqual({ code: "ArrowLeft" });
  expect(padKey("down", "popup", true)).toEqual({ code: "ArrowDown" });
  expect(padKey("previous", "choice", true)).toEqual({
    code: "Tab",
    shiftKey: true,
  });
});

it("stops polling while disconnected, never repeats confirmation and cleans up on disposal", () => {
  let connect: () => void = () => {};
  const remove = vi.fn();
  vi.stubGlobal("window", {
    addEventListener: (_event: string, fn: () => void) => {
      connect = fn;
    },
    removeEventListener: remove,
  });
  vi.stubGlobal("document", { hidden: false });
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => time);
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
  const pads: {
    buttons: typeof buttons;
    connected: boolean;
    mapping: string;
    axes: number[];
  }[] = [];
  const getGamepads = vi.fn(() => pads);
  vi.stubGlobal("navigator", { getGamepads });
  const send = vi.fn(),
    input = createPadInput(send);
  input.poll();
  input.poll();
  expect(getGamepads).toHaveBeenCalledTimes(1);
  pads.push({ buttons, connected: true, mapping: "standard", axes: [] });
  connect();
  buttons[0].pressed = true;
  input.poll();
  time = 1500;
  input.poll();
  expect(send).toHaveBeenCalledExactlyOnceWith("confirm");
  buttons[0].pressed = false;
  buttons[13].pressed = true;
  input.poll();
  time = 1800;
  input.poll();
  expect(send).toHaveBeenCalledTimes(2);
  time = 1900;
  input.poll();
  expect(send).toHaveBeenCalledTimes(3);
  input.dispose();
  expect(remove).toHaveBeenCalledWith("gamepadconnected", connect);
});
it("keeps grid directions spatial, bumpers sequential and alternate isolated", () => {
  expect(padKey("left", "grid", true)).toEqual({ code: "ArrowLeft" });
  expect(padKey("down", "grid", true)).toEqual({ code: "ArrowDown" });
  expect(padKey("previous", "grid", true)).toEqual({
    code: "Tab",
    shiftKey: true,
  });
  expect(padKey("alternate", "grid", true)).toEqual({ code: "Space" });
  expect(padKey("alternate", "popup", true)).toEqual({ code: "" });
  expect(padKey("alternate", "button", true)).toEqual({ code: "" });
});
