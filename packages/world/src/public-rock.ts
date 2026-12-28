import { STATION_PLANS } from "@sidereal/content/station-plan";
import { constructionHash } from "@sidereal/sim/construction-transactions";

const names = STATION_PLANS.map(({ name }) => name.toLowerCase());
const aliases = new Map<string, string>();

/** Map ids cannot contain @. Keep a stable handle across pilots and changes
 * to discovery. Only the field part changes, so cut pieces still match
 * their parent and the client can still associate loose ore with the rock. */
export function rockFieldAlias(field: string) {
  const known = aliases.get(field);
  if (known) return known;
  const lower = field.toLowerCase();
  if (!names.some((name) => lower.includes(name))) return field;
  const key = "@" + constructionHash(field).slice(0, 24);
  if (aliases.size >= 256) aliases.clear();
  aliases.set(field, key);
  return key;
}

export function publicRockId(id: string) {
  // Static rocks end in an index. Generated ones have a cell and a slot,
  // sometimes followed by a fragment path. The field itself may contain ':'.
  const match = /^([^:]+:)(.+?)(:-?\d+:-?\d+:\d+(?:~[\d.]+)?|:\d+)$/.exec(id);
  if (!match) return id;
  const field = rockFieldAlias(match[2]!);
  return field === match[2] ? id : match[1] + field + match[3];
}
