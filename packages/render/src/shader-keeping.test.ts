import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { keepShaders } from "./shader-keeping";

const shader = (engine: NullEngine, name: string) =>
  engine.createEffect(
    {
      vertexSource: "void main(){}",
      fragmentSource: `void main(){} // ${name}`,
    },
    {
      attributes: [],
      uniformsNames: [],
      uniformBuffersNames: [],
      samplers: [],
    } as never,
    engine,
  );

test("a shader is still there when its last user went and the next one comes", () => {
  const engine = new NullEngine();
  keepShaders(engine, 2);
  const gate = shader(engine, "gate");
  expect(shader(engine, "gate")).toBe(gate);
  gate.dispose();
  gate.dispose();
  expect(gate.isDisposed).toBe(false);
  expect(shader(engine, "gate")).toBe(gate);
  gate.dispose();
  // Only so many are kept, and never one in use is thrown away.
  const used = shader(engine, "used");
  for (const name of ["a", "b", "c", "d"]) shader(engine, name).dispose();
  shader(engine, "e");
  expect(gate.isDisposed).toBe(true);
  expect(used.isDisposed).toBe(false);
  used.dispose();
  engine.dispose();
});
