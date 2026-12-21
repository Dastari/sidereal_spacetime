import { expect, test, vi } from "vitest";
import { guardTextureBindingFailure } from "./render-backend";

function missingTexture() {
  const error = new TypeError(
    "Cannot read properties of undefined (reading '_hardwareTexture')",
  );
  error.stack +=
    "\n at e.getBindGroups (webgpu-backend.js:449:58754)\n at lo._finalizeFrame (math.vector.js:2:67899)";
  return error;
}

test("recover once when a WebGPU camera texture disappears and never resubmit the broken frame", () => {
  const error = missingTexture();
  const render = vi.fn(() => {
    throw error;
  });
  const recover = vi.fn();
  const frame = guardTextureBindingFailure("webgpu", render, recover);
  frame();
  frame();
  expect(render).toHaveBeenCalledTimes(1);
  expect(recover).toHaveBeenCalledExactlyOnceWith(error);
});

test("do not hide other render errors or redirect WebGL frames", () => {
  const recover = vi.fn();
  const error = missingTexture();
  const render = () => {
    throw error;
  };
  expect(() => guardTextureBindingFailure("webgl", render, recover)()).toThrow(
    error,
  );
  error.stack = "at getBindGroups";
  expect(() => guardTextureBindingFailure("webgpu", render, recover)()).toThrow(
    error,
  );
  const other = missingTexture();
  other.message = "unrelated";
  expect(() =>
    guardTextureBindingFailure(
      "webgpu",
      () => {
        throw other;
      },
      recover,
    )(),
  ).toThrow(other);
  expect(recover).not.toHaveBeenCalled();
});
