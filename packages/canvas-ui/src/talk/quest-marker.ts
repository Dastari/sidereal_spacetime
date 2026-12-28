import { type BearingMarker, markerBounds } from "../edge-markers";
import { overlaps, type Rect } from "../layout";

/** A mark over a person or a sign, or beside it: never on it.
 * Keep TALK next to the person. Stacking above the player and then a speech
 * bubble can move the star all the way to a different counter. */
export function talkMarker(
  person: Rect,
  avoid: readonly Rect[],
  width: number,
  height: number,
  texts: Pick<BearingMarker, "label" | "waypoint"> = { label: "Talk" },
) {
  const box = markerBounds({ x: 0, y: 0, ...texts });
  const x = person.x + person.w / 2;
  const y = person.y + (person.h - box.h) / 2 - box.y;
  const side = (person.w + box.w) / 2 + 6;
  return [
    { x, y: person.y - box.h - box.y - 6 },
    { x: x - side, y },
    { x: x + side, y },
    { x, y: person.y + person.h - box.y + 6 },
  ].find((at) => {
    const bounds = markerBounds({ ...at, ...texts });
    return (
      bounds.x >= 4 &&
      bounds.y >= 4 &&
      bounds.x + bounds.w <= width - 4 &&
      bounds.y + bounds.h <= height - 4 &&
      !avoid.some((r) => overlaps(bounds, r))
    );
  });
}
