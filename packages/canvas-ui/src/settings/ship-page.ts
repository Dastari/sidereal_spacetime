/** What belongs to the ship and is no setting: its services, the resupply and its name (#3039). One
 * page of its own, so whoever draws the ship can put it where it fits. */
import {
  drawButton,
  drawSectionHeading,
  drawText,
  type KitIcon,
} from "../kit/display";
import type { Rect } from "../layout";
import { drawShipRearm, rearmHeight } from "../ship-rearm";
import { palette, type CanvasUI } from "../toolkit";

const ICONS: Readonly<Record<string, KitIcon>> = {
  "ship-systems": "gauge",
  "ship-rights": "users",
  cargo: "crate",
  "component-control": "gear",
  "build-line": "split",
  atmosphere: "life-support",
  "eva-links": "dock",
  "own-station": "home",
  "place-station-core": "station",
};
/** These have a place of their own: the row of windows, the character and developer mode. */
export const ELSEWHERE: ReadonlySet<string> = new Set([
  "quests",
  "wallet",
  "eva-suit",
  "developer",
]);
const ofPlace = (id: string) =>
  id === "own-station" || id === "place-station-core" || id.startsWith("shop:");

export interface ShipPageProps {
  readonly services: readonly { id: string; label: string }[];
  readonly open?: (id: string) => void;
  readonly rearm?: Parameters<typeof drawShipRearm>[2];
  readonly sendRearm?: Parameters<typeof drawShipRearm>[3];
  /** Aboard a station: there is no vessel here to name. */
  readonly visiting?: boolean;
  /** Only the owner names a ship. */
  readonly own?: boolean;
  readonly draft: string;
  readonly setDraft: (value: string) => void;
  readonly rename: () => void;
  readonly renameDisabled?: boolean;
  readonly pending: boolean;
}
/** The services that this page shows. */
export const shipServices = (services: ShipPageProps["services"]) =>
  services.filter(({ id }) => !ELSEWHERE.has(id));

/** Returns the height used. */
export function drawShipPage(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  v: ShipPageProps,
) {
  let y = r.y;
  const heading = (title: string) => {
    if (y > r.y) y += 20;
    y += drawSectionHeading(ui, { ...r, y, h: 18 }, title) + 12;
  };
  const h = ui.phone ? 48 : 44,
    gap = 8,
    columns = r.w >= 400 ? 2 : 1,
    w = (r.w - gap * (columns - 1)) / columns;
  const buttons = (list: ShipPageProps["services"]) => {
    list.forEach(({ id, label }, i) =>
      drawButton(
        ui,
        "service-" + id,
        label,
        {
          x: r.x + (i % columns) * (w + gap),
          y: y + Math.floor(i / columns) * (h + gap),
          w,
          h,
        },
        () => v.open?.(id),
        {
          icon: ICONS[id] ?? (id.startsWith("shop:") ? "store" : "settings"),
          align: "start",
          fontSize: 16,
          disabled: !v.open,
        },
      ),
    );
    y += Math.ceil(list.length / columns) * (h + gap) - gap;
  };
  const all = shipServices(v.services),
    ship = all.filter(({ id }) => !ofPlace(id)),
    place = all.filter(({ id }) => ofPlace(id));
  heading("Services");
  if (ship.length) buttons(ship);
  else {
    const said = v.visiting
      ? "Board your ship to use its services."
      : "None available on this vessel.";
    drawText(ui, said, r.x, y, { size: 14, color: palette.muted, width: r.w });
    y += 18;
  }
  if (v.rearm) {
    heading("Ammunition");
    const h = rearmHeight(r.w, !!v.rearm.stationId);
    drawShipRearm(ui, { ...r, y, h }, v.rearm, v.sendRearm);
    y += h;
  }
  if (place.length) {
    heading("At this place");
    buttons(place);
  }
  if (v.visiting || !v.own) return y - r.y;
  heading("Name");
  const beside = r.w >= 380,
    save = beside ? 130 : r.w;
  ui.input(
    "ship-name",
    "Vessel name",
    v.draft,
    { x: r.x, y, w: beside ? r.w - save - gap : r.w, h },
    v.setDraft,
    48,
  );
  if (!beside) y += h + gap;
  drawButton(
    ui,
    "rename",
    "Save name",
    { x: r.x + r.w - save, y, w: save, h },
    v.rename,
    { variant: "primary", pending: v.pending, disabled: v.renameDisabled },
  );
  return y + h - r.y;
}
