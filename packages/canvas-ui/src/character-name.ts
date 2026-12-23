export const CHARACTER_NAME_MAX = 40;
/** Reasons the server would refuse a name, checked before sending it. */
export function characterNameProblem(
  value: string,
  taken: readonly string[] = [],
) {
  const name = value.trim();
  if (name.length < 2 || name.length > CHARACTER_NAME_MAX)
    return `Use 2 to ${CHARACTER_NAME_MAX} characters.`;
  if (taken.some((other) => other.trim().toLowerCase() === name.toLowerCase()))
    return "You already have a character with this name.";
  return "";
}
