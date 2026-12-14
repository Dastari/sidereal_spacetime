// Presentation only. Keep the server's aim, inputs and accepted actions unchanged.
export type CrewStance = "hip" | "aim" | "scoped";
export function resolveCrewStance(
  requested: CrewStance,
  pose?: string,
): CrewStance {
  return requested === "scoped" && pose !== "rifle" ? "aim" : requested;
}
export function nextCrewStance(current: CrewStance, pose?: string): CrewStance {
  const stance = resolveCrewStance(current, pose);
  if (stance === "hip") return "aim";
  if (stance === "aim" && pose === "rifle") return "scoped";
  return "hip";
}
