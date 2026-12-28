/** What a named material of a planet is: its finish, tint and light. No engine here, the worker reads it too. */
export type Finish =
  | "glacier"
  | "sandstone"
  | "sand"
  | "regolith"
  | "moon"
  | "moonsand"
  | "mineral"
  | "corrosion"
  | "brine"
  | "water"
  | "reef"
  | "grass"
  | "canopy"
  | "coast"
  | "basalt"
  | "molten"
  | "geode"
  | "facet"
  | "fracture";

/** The materials of a moon are named after it: `planets--rocky-moon-2-crust`. */
const MOON = /^planets--([a-z-]+)-moon-\d-/;
function moonFinish(world: string, role: string): Finish | undefined {
  if (role.includes("mineral-cover")) return "reef";
  if (role.endsWith("-mineral")) return undefined;
  if (role.endsWith("green-cap")) return "grass";
  if (world === "toxic")
    return role === "wet-chemical-fault" ? "brine" : "corrosion";
  if (world === "volcanic")
    return role === "molten-fault"
      ? "molten"
      : role === "heated-shoulder"
        ? undefined
        : "basalt";
  return world === "desert" ? "moonsand" : "moon";
}

export function geologyFinish(
  layout: string,
  role: string,
): Finish | undefined {
  if (layout.endsWith("-moon-craters")) {
    if (role === "canopy-bright" || role === "canopy-dark") return "canopy";
    if (role === "pale-white-upper-district") return "moon";
    const world = MOON.exec(role);
    return world
      ? moonFinish(world[1], role.slice(world[0].length))
      : undefined;
  }
  if (
    (layout === "single-glacial-cut-diagnostic" ||
      layout === "ice-moon-glacial") &&
    [
      "powder-snow",
      "pale-ice-edge",
      "cobalt-ice",
      "cyan-ice-face",
      "deep-ice",
    ].includes(role)
  )
    return "glacier";
  if (
    layout === "ocean-island-geology" ||
    layout === "temperate-native-continents"
  ) {
    if (role === "deep-cobalt") return "water";
    if (role.endsWith("shallow-turquoise") || role.endsWith("shelf-blue"))
      return "reef";
    if (role.endsWith("plateau-green")) return "grass";
    if (role === "canopy-bright" || role === "canopy-dark") return "canopy";
    if (
      role.endsWith("coastal-rock") ||
      role.endsWith("coastal-stratum") ||
      role.endsWith("cliff-shadow") ||
      role.endsWith("pale-beach")
    )
      return "coast";
  }
  if (layout === "desert-geology" && role.startsWith("sand-")) return "sand";
  if (
    layout === "desert-geology" &&
    ["mesa-rust", "canyon-burgundy", "mesa-cap", "sandstone-light"].includes(
      role,
    )
  )
    return "sandstone";
  if (layout === "rocky-crater-geology") {
    if (role === "warm-mineral") return "mineral";
    if (
      [
        "regolith-lilac",
        "sunlit-rim",
        "dark-cavity",
        "fractured-side",
        "pale-fracture",
      ].includes(role)
    )
      return "regolith";
    if (role === "cool-lunar-fault") return "moon";
  }
  if (
    layout === "connected-toxic-crust" &&
    [
      "toxic-dark-plateau",
      "weathered-olive-rock",
      "chimney-wall",
      "deep-chemical-cleft",
      "chimney-cap",
      "chemical-crust",
    ].includes(role)
  )
    return "corrosion";
  if (
    layout === "connected-toxic-crust" &&
    ["chemical-liquid", "chemical-shallow", "chemical-active"].includes(role)
  )
    return "brine";
  if (layout === "volcanic-regional-geology") {
    if (
      ["basalt-dark", "basalt-cliff", "basalt-top", "sealed-rock"].includes(
        role,
      )
    )
      return "basalt";
    if (role === "molten-core" || role === "hot-vent") return "molten";
  }
  if (layout === "crystal-geology" || layout === "crystal-moon-native-body") {
    if (["dark-lilac-crust", "fracture-shadow", "cliff-edge"].includes(role))
      return "geode";
    if (role === "geode-fracture-magenta") return "fracture";
    if (
      [
        "crystal-violet",
        "crystal-magenta",
        "crystal-dark-facet",
        "crystal-bright-edge",
        "crystal-core-plane",
      ].includes(role)
    )
      return "facet";
  }
}

/** The pictures of the moons are shades of clay. These tints give each its own
 * place beside its planet; the dark insides of the craters keep theirs (#240). */
const MOON_COLOURS: Record<string, readonly [number, number, number]> = {
  "desert-moon-1": [1.45, 0.52, 0.44],
  "desert-moon-2": [1.6, 1.12, 0.62],
  "rocky-moon-2": [1.9, 1.02, 0.48],
  "gas-giant-moon-1": [1.3, 0.92, 1.45],
  "gas-giant-moon-2": [0.82, 1.08, 1.75],
  "gas-giant-moon-3": [1.24, 0.94, 1.5],
  "ocean-moon-1": [0.75, 1.15, 1.45],
  "ocean-moon-2": [0.6, 1.2, 1.5],
};
/** The tint of a material of a moon, if it has one. */
export function moonTint(role: string) {
  const [, moon, part] = /^planets--([a-z-]+-moon-\d)-(.+)$/.exec(role) ?? [],
    tint = moon ? MOON_COLOURS[moon] : undefined;
  return !tint || part!.includes("cavity") || /mineral|cap$/.test(part!)
    ? undefined
    : tint;
}

// Recover detail in the darkest facets and accent seams under the shared
// distant key light. This gain applies only to direct illumination.
export function surfaceGain(role: string) {
  switch (role) {
    case "deep-cobalt":
      return 1.51;
    case "crystal-violet":
    case "crystal-magenta":
    case "crystal-bright-edge":
      return 4.2;
    case "crystal-dark-facet":
      return 2.3;
    case "warm-mineral":
      return 3.5;
    case "chemical-crust":
    case "chemical-liquid":
    case "chemical-shallow":
      return 1.75;
    case "cobalt-ice":
    case "cyan-ice-face":
      return 1.3;
    default:
      return 1;
  }
}

/** Exact authored Crystal5 placement identities; never inferred from mesh names. */
export const CRYSTAL_REFERENCE_HERO_IDS = [
  "colossal-0-0",
  "colossal-2-0",
  "colossal-4-0",
  "colossal-6-0",
] as const;
