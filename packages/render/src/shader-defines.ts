/**
 * Babylon builds a shader for each different list of settings, also when a setting changes nothing in the
 * text: a mesh with a 32-bit index buffer got a copy of a shader that was there already. About one in eleven
 * shaders of a ship was such a copy (#616). Each setting here is only ever read together with the other one.
 */
export const ONLY_WITH: Readonly<Record<string, string>> = {
  VERTEX_PULLING_USE_INDEX_BUFFER: "USE_VERTEX_PULLING",
  VERTEX_PULLING_INDEX_BUFFER_32BITS: "USE_VERTEX_PULLING",
  ALPHATEST_AFTERALLALPHACOMPUTATIONS: "ALPHATEST",
  NONUNIFORMSCALING: "NORMAL",
};
/** Read by no shader. It follows the light budget, which grows while the game loads, so each lit
 * shader that was built before was built again (#1694). */
export const NEVER_READ = "MAXLIGHTCOUNT";
const line = (name: string) =>
  new RegExp(`^#define ${name}(?: .*)?(?:\\n|$)`, "m");
const unread = line(NEVER_READ);
const rules = Object.entries(ONLY_WITH).map(
  ([name, needed]) => [name, line(name), line(needed)] as const,
);

/** The same settings without those that change nothing in the shader. */
export function definesThatMatter(defines: string) {
  defines = defines.replace(unread, "");
  for (const [name, setting, needed] of rules)
    if (defines.includes(name) && !needed.test(defines))
      defines = defines.replace(setting, "");
  return defines;
}
