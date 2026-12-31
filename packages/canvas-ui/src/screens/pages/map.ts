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
import { drawText, nameText, textWidth } from "../../kit/display/text";
import type { Rect } from "../../layout";
import { deckScene, type MapPlace, mapPlaces } from "../../station-map";
import { type CanvasUI, palette, rgba } from "../../toolkit";
import type { IdlePicture } from "../pictures";
import type { ScreenSource } from "../sheet-view";

const ROOM = "map-room-";
/** The rooms of the deck without a word, the place of the panel, and the way. */
const shapeOf = ([x0, y0, x1, y1]: readonly number[]) =>
  (x1! - x0!) / (y1! - y0!);
export function deckPicture(
  ways: StationWays,
  here: WayPlace,
  guide?: StationGuide,
  /** The rooms can be pressed, and the one under the pointer lights up. */
  use?: { press(room: string): void; over(room: string | undefined): void },
  /** On a tall glass only the part around the panel, as large as it can be read. */
  near = false,
): IdlePicture {
  const { bounds, areas } = deckScene(ways.plan, here.wing, here.deck),
    [x0, y0, x1, y1] = bounds,
    legs = (guide?.legs ?? []).filter(
      (leg) => leg.deck === here.deck && leg.wing === here.wing,
    );
  return (ui: CanvasUI, r: Rect, t: number) => {
    const c = ui.ctx,
      whole = Math.min(r.w / (x1 - x0), r.h / (y1 - y0)),
      closer = near && r.h > r.w,
      k = closer ? Math.max(whole, (r.h * 0.9) / (y1 - y0)) : whole,
      wide = (x1 - x0) * k,
      left =
        wide > r.w
          ? r.x +
            Math.min(0, Math.max(r.w - wide, r.w / 2 - (here.at[0] - x0) * k))
          : r.x + (r.w - wide) / 2,
      low = r.y + (r.h + (y1 - y0) * k) / 2,
      at = ([x, y]: readonly [number, number]) =>
        [left + (x - x0) * k, low - (y - y0) * k] as const,
      line = Math.max(1.2, r.h * 0.022),
      hovered =
        use &&
        areas.find(
          ({ id, press }) =>
            press && (ui.hover === ROOM + id || ui.focus === ROOM + id),
        )?.id;
    use?.over(hovered);
    c.save();
    if (closer) {
      c.beginPath();
      c.rect(r.x, r.y, r.w, r.h);
      c.clip();
    }
    for (const { loops, color, id, label, press } of areas) {
      if (use && press) {
        const corners = loops[0]!.map(at),
          [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)],
          rect = { x: Math.min(...xs), y: Math.min(...ys) };
        ui.hits.push({
          ...{ id: ROOM + id, label: label ?? "", action: () => use.press(id) },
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
        ? rgba(color, [here.room, guide?.to, hovered].includes(id) ? 1 : 0.7)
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
      dot = Math.max(2, r.h * 0.04);
    // A ring that goes out from the place, one step a second.
    c.strokeStyle = rgba(palette.text, t % 2 ? 0.35 : 0.8);
    c.lineWidth = line * 0.7;
    c.beginPath();
    c.arc(x, y, dot * (t % 2 ? 2.3 : 1.7), 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = palette.text;
    c.beginPath();
    c.arc(x, y, dot, 0, Math.PI * 2);
    c.fill();
    c.restore();
  };
}

/** For the room: the deck as high as the glass, with the name of the place in large
 * letters beside it, or under it where a narrow glass has no room for that. */
export function placePicture(name: string, deck: IdlePicture): IdlePicture {
  const words = name.split(" ");
  return (ui, r, t) => {
    const least = ui.screen?.least ?? 16,
      /** The words in so many lines, and the largest letters they have room for. */
      set = (count: number, w: number, h: number) => {
        const lines = Array.from({ length: count }, (_, n) =>
            words
              .filter((_, i) => Math.floor((i * count) / words.length) === n)
              .join(" "),
          ),
          widest = Math.max(...lines.map((line) => textWidth(ui, line, 100)));
        return { lines, size: Math.min(h / (count * 1.1), (w * 100) / widest) };
      },
      // What a deck about as wide as high leaves free.
      side = Math.max(r.w * 0.38, r.w - r.h * 1.45),
      beside = [1, 2, 3]
        .filter((count) => count <= words.length)
        .map((count) => set(count, side, r.h * 0.8))
        .reduce((best, now) => (now.size > best.size ? now : best)),
      fits = r.w > r.h * 1.5 && beside.size >= least,
      { lines, size: most } = fits ? beside : set(1, r.w, r.h * 0.4);
    if (most < least) return deck(ui, r, t);
    const size = Math.min(most, r.h * 0.34),
      high = lines.length * size * 1.1,
      map = fits
        ? { ...r, w: r.w - side - 8 }
        : { ...r, h: r.h - high - size * 0.1 },
      top = fits ? r.y + (r.h - high) / 2 : r.y + r.h - high;
    deck(ui, map, t);
    lines.forEach((line, i) => {
      const x = fits
        ? map.x + map.w + 8
        : r.x + (r.w - textWidth(ui, line, size)) / 2;
      drawText(ui, line, x, top + i * size * 1.1, {
        ...{ size, color: palette.text },
      });
    });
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
  type Area = {
    readonly id: string;
    readonly name: string;
    readonly color: string;
    readonly places: readonly MapPlace[];
  };
  let known:
    { places: readonly MapPlace[]; areas: readonly Area[] } | undefined;
  /** The way to every room takes a large station longer than a picture may take. Only whoever uses the
   * map needs them: for people who pass by it shows no more than the deck. */
  const all = () => {
    if (known) return known;
    const places = mapPlaces(ways, here)
      .filter(
        ({ room, distance }) =>
          distance !== undefined &&
          distance > 0 &&
          ways.rooms.get(room)?.access === "public",
      )
      .sort((a, b) => a.distance! - b.distance!);
    return (known = {
      places,
      areas: ways.plan.districts
        .map(({ id, name, color }) => ({
          ...{ id, name, color },
          places: places.filter(({ district }) => district === id),
        }))
        .filter((area) => area.places.length),
    });
  };
  const shape = shapeOf(deckScene(ways.plan, here.wing, here.deck).bounds),
    quiet = deckPicture(ways, here, undefined, undefined, true),
    placed = placePicture(
      nameText(ways.rooms.get(here.room)?.name ?? "Map"),
      quiet,
    ),
    pressed = deckPicture(ways, here, undefined, {
      press(room) {
        const place = all().places.find((it) => it.room === room);
        if (place) choose(place)();
      },
      over(room) {
        if (room === over) return;
        over = room;
        options.change();
      },
    });
  let over: string | undefined;
  let area: Area | undefined,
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
  /** Beside the map on a wide glass: one press, and the way is lit. */
  const nearest = () =>
    all()
      .places.slice(0, 3)
      .map((place) => ({
        ...{ id: place.room, label: nameText(place.name) },
        ...{ value: walkingDistance(place.distance!), run: choose(place) },
      }));
  const back = () => {
    // A room pressed on the map itself has its way back too.
    if (!finding && !chosen) return false;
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
          pictureShape: shape,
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
          tiles: all().areas.map((it) => ({
            ...{ id: it.id, label: nameText(it.name) },
            ...{ art: "map-pin", color: it.color },
            run: go(() => (area = it)),
          })),
        };
      const { places, areas } = all(),
        place = places.find(({ room }) => room === over),
        room = ways.rooms.get(over ?? here.room);
      return {
        ...{ id: "map", title: "Map", icon: "map-pin" },
        picture: (ui, r) => pressed(ui, r, 0),
        pictureShape: shape,
        extra: nearest(),
        // The name goes into the strip, and the map has the rest.
        small: {
          title: nameText(room?.name ?? "Station"),
          ...{ headline: undefined, text: undefined, extra: undefined },
        },
        headline: nameText(room?.name ?? "Station"),
        text: place
          ? `${walkingDistance(place.distance!)} from here.`
          : `You are here, deck ${here.deck}.`,
        // Where no way leads out of there is nothing to look for.
        keys: areas.length
          ? [
              {
                ...{ id: "find", label: "Find a place", icon: "search" },
                ...{ variant: "primary", run: go(() => (finding = true)) },
              },
            ]
          : [],
      };
    },
    room: () => ({
      ...{ title: "Map", icon: "map-pin", whole: true, picture: placed },
    }),
  };
}
