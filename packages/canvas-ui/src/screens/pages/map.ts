/** The map on a panel of a station: where one is, large places to press, and the way
 * there. It shows only what everybody may know of the station. The panel hangs where
 * it hangs, so its map does not change while somebody walks about. */
import {
  stationGuide,
  type StationGuide,
  type StationWays,
  walkingDistance,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { nameText } from "../../kit/display/text";
import type { Rect } from "../../layout";
import { deckScene, type MapPlace, mapPlaces } from "../../station-map";
import { type CanvasUI, palette, rgba } from "../../toolkit";
import type { IdlePicture } from "../pictures";
import type { ScreenSource } from "../sheet-view";

const ROOM = "map-room-";
/** The rooms of the deck without a word, the place of the panel, and the way. */
export function deckPicture(
  ways: StationWays,
  here: WayPlace,
  guide?: StationGuide,
  /** The rooms can be pressed, and the one under the pointer lights up. */
  use?: { press(room: string): void; over(room: string | undefined): void },
): IdlePicture {
  const { bounds, areas } = deckScene(ways.plan, here.wing, here.deck),
    [x0, y0, x1, y1] = bounds,
    legs = (guide?.legs ?? []).filter(
      (leg) => leg.deck === here.deck && leg.wing === here.wing,
    );
  return (ui: CanvasUI, r: Rect, t: number) => {
    const c = ui.ctx,
      k = Math.min(r.w / (x1 - x0), r.h / (y1 - y0)),
      left = r.x + (r.w - (x1 - x0) * k) / 2,
      low = r.y + (r.h + (y1 - y0) * k) / 2,
      at = ([x, y]: readonly [number, number]) =>
        [left + (x - x0) * k, low - (y - y0) * k] as const,
      line = Math.max(3, r.h * 0.022),
      hovered =
        use &&
        areas.find(
          ({ id, press }) =>
            press && (ui.hover === ROOM + id || ui.focus === ROOM + id),
        )?.id;
    use?.over(hovered);
    c.save();
    for (const { loops, color, id, label, press } of areas) {
      if (use && press) {
        const corners = loops[0]!.map(at),
          [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)],
          rect = { x: Math.min(...xs), y: Math.min(...ys) };
        ui.hits.push({
          ...{ id: ROOM + id, label, action: () => use.press(id) },
          rect: {
            ...rect,
            w: Math.max(...xs) - rect.x,
            h: Math.max(...ys) - rect.y,
          },
        });
      }
      c.beginPath();
      for (const loop of loops) {
        loop.forEach((point, i) =>
          i ? c.lineTo(...at(point)) : c.moveTo(...at(point)),
        );
        c.closePath();
      }
      c.fillStyle = color
        ? rgba(color, [here.room, guide?.to, hovered].includes(id) ? 1 : 0.5)
        : rgba(palette.muted, 0.16);
      c.fill();
      c.strokeStyle = "rgba(4,8,20,0.9)";
      c.lineWidth = Math.max(1, line * 0.35);
      c.stroke();
      if (id !== hovered) continue;
      c.strokeStyle = palette.text;
      c.lineWidth = line * 0.7;
      c.stroke();
    }
    c.lineJoin = c.lineCap = "round";
    for (const [width, color] of [
      [line * 2, "rgba(4,8,20,0.85)"],
      [line, palette.gold],
    ] as const) {
      c.strokeStyle = color;
      c.lineWidth = width;
      for (const { points } of legs) {
        c.beginPath();
        points.forEach((point, i) =>
          i ? c.lineTo(...at(point)) : c.moveTo(...at(point)),
        );
        c.stroke();
      }
    }
    const [x, y] = at(here.at),
      dot = Math.max(4, r.h * 0.035);
    // A ring that goes out from the place, one step a second.
    c.strokeStyle = rgba(palette.text, t % 2 ? 0.35 : 0.8);
    c.lineWidth = line * 0.7;
    c.beginPath();
    c.arc(x, y, dot * (t % 2 ? 2.6 : 1.8), 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = palette.text;
    c.beginPath();
    c.arc(x, y, dot, 0, Math.PI * 2);
    c.fill();
    c.restore();
  };
}

export function createMapSource(
  ways: StationWays,
  /** Where the panel hangs. */
  here: WayPlace,
  /** Light the way to a room for this player, or put it out. */
  guide: (room: string | undefined) => void,
  options: { readonly change: () => void },
): ScreenSource {
  const places = mapPlaces(ways, here).filter(
      ({ room, distance }) =>
        distance !== undefined &&
        distance > 0 &&
        ways.rooms.get(room)?.access === "public",
    ),
    areas = ways.plan.districts
      .map(({ id, name, color }) => ({
        ...{ id, name, color },
        places: places
          .filter(({ district }) => district === id)
          .sort((a, b) => a.distance! - b.distance!),
      }))
      .filter((area) => area.places.length),
    quiet = deckPicture(ways, here),
    pressed = deckPicture(ways, here, undefined, {
      press(room) {
        const place = places.find((it) => it.room === room);
        if (place) choose(place)();
      },
      over(room) {
        if (room === over) return;
        over = room;
        options.change();
      },
    });
  let over: string | undefined;
  let area: (typeof areas)[number] | undefined,
    finding = false,
    chosen: { place: MapPlace; picture: IdlePicture } | undefined;
  const go = (change: () => void) => () => {
    change();
    options.change();
  };
  const choose = (place: MapPlace) =>
    go(() => {
      chosen = {
        place,
        picture: deckPicture(ways, here, stationGuide(ways, here, place.room)),
      };
      guide(place.room);
    });
  const back = () => {
    if (!finding) return false;
    go(() => {
      if (chosen) chosen = undefined;
      else if (area) area = undefined;
      else finding = false;
    })();
    return true;
  };
  return {
    back,
    sheet() {
      if (chosen) {
        const { place, picture } = chosen;
        return {
          ...{ id: "way", title: "Map", icon: "map-pin", back },
          picture: (ui, r) => picture(ui, r, 0),
          headline: nameText(place.name),
          text:
            place.deck === here.deck
              ? `${walkingDistance(place.distance!)}. Follow the star.`
              : `Deck ${place.deck}, ${walkingDistance(place.distance!)}. Follow the star.`,
          keys: [
            {
              ...{ id: "stop", label: "No star", icon: "close" },
              run: go(() => {
                guide(undefined);
                chosen = undefined;
              }),
            },
          ],
        };
      }
      if (area)
        return {
          ...{ id: `area-${area.id}`, title: nameText(area.name) },
          ...{ icon: "map-pin", back },
          tiles: area.places.map((place) => ({
            ...{ id: place.room, label: nameText(place.name) },
            ...{ value: walkingDistance(place.distance!), run: choose(place) },
          })),
        };
      if (finding)
        return {
          ...{ id: "areas", title: "Where to?", icon: "map-pin", back },
          tiles: areas.map((it) => ({
            ...{ id: it.id, label: nameText(it.name) },
            ...{ art: "map-pin", color: it.color },
            run: go(() => (area = it)),
          })),
        };
      const place = places.find(({ room }) => room === over),
        room = ways.rooms.get(over ?? here.room);
      return {
        ...{ id: "map", title: "Map", icon: "map-pin" },
        picture: (ui, r) => pressed(ui, r, 0),
        headline: nameText(room?.name ?? "Station"),
        text: place
          ? `${walkingDistance(place.distance!)} from here.`
          : `You are here, deck ${here.deck}.`,
        keys: [
          {
            ...{ id: "find", label: "Find a place", icon: "search" },
            ...{ variant: "primary", run: go(() => (finding = true)) },
          },
        ],
      };
    },
    room: () => ({
      ...{ title: "Map", icon: "map-pin", picture: quiet },
    }),
  };
}
