/**
 * Babylon builds a shader for each different list of settings, also when a setting changes nothing in the
 * text: a mesh with a 32-bit index buffer got a copy of a shader that was there already. About one in eleven
 * shaders of a ship was such a copy (#616). Each setting here is only ever read together with the other one.
 */
export const ONLY_WITH: Readonly<Record<string, string>> = {
  VERTEX_PULLING_USE_INDEX_BUFFER: "USE_VERTEX_PULLING",
  VERTEX_PULLING_INDEX_BUFFER_32BITS: "USE_VERTEX_PULLING",
  ALPHATEST_AFTERALLALPHACOMPUTATIONS: "ALPHATEST",
  // The lights are counted from 0, so without the first there is none.
  MAXLIGHTCOUNT: "LIGHT0",
  NONUNIFORMSCALING: "NORMAL",
};
const line = (name: string) =>
  new RegExp(`^#define ${name}(?: .*)?(?:\\n|$)`, "m");
const rules = Object.entries(ONLY_WITH).map(
  ([name, needed]) => [name, line(name), line(needed)] as const,
);

/** The same settings without those that change nothing in the shader. */
export function definesThatMatter(defines: string) {
  for (const [name, setting, needed] of rules)
    if (defines.includes(name) && !needed.test(defines))
      defines = defines.replace(setting, "");
  return defines;
}
