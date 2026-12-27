import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { actionText, drawText, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

/** The panel at the lock of a ship's own hangar: into whose hangar it leads, and who may come along.
 * The server decides; a press only asks. */
export interface HangarPanelState {
  /** The hangars under this pad that are open to the player. */
  hangars: readonly {
    shipId: string;
    shipName: string;
    /** Whose ship it is, when it is not the player's. */
    ownerName?: string;
    /** The lock leads into this one. */
    enters: boolean;
  }[];
  /** The player's own hangar behind this lock. */
  own?: {
    shipId: string;
    /** People at the lock who are not let in yet. */
    waiting: readonly HangarPerson[];
    guests: readonly HangarPerson[];
  };
}
export interface HangarPerson {
  id: string;
  name: string;
}
const ROW = 40,
  GAP = 6,
  HEAD = 38,
  LABEL = 24,
  /** So many people at the lock have a button; the others wait for the next look. */
  WAITING = 4;

type Line =
  | { label: string }
  | { id: string; text: string; icon?: "lock" | "unlock"; about: string }
  | { hangar: HangarPanelState["hangars"][number] };
function linesOf({ hangars, own }: HangarPanelState): Line[] {
  return [
    ...(hangars.length > 1
      ? [{ label: "Go into" }, ...hangars.map((hangar) => ({ hangar }))]
      : []),
    ...(own?.waiting.length
      ? [
          { label: "At the lock" },
          ...own.waiting.slice(0, WAITING).map(({ id, name }) => ({
            id,
            text: actionText("Let in", name),
            icon: "unlock" as const,
            about: "They may walk in while your ship is down here",
          })),
        ]
      : []),
    ...(own?.guests.length
      ? [
          { label: "May come in" },
          ...own.guests.map(({ id, name }) => ({
            id,
            text: actionText("Shut out", name),
            icon: "lock" as const,
            about: "They stand in front of the lock again",
          })),
        ]
      : []),
  ];
}
const heightOf = (line: Line) => ("label" in line ? LABEL : ROW + GAP);
/** 0: there is nothing to choose here. */
export function hangarPanelHeight(state: HangarPanelState) {
  const lines = linesOf(state);
  return lines.length
    ? HEAD + lines.reduce((sum, line) => sum + heightOf(line), 0) + 6
    : 0;
}

export function drawHangarPanel(
  ui: CanvasUI,
  area: Rect,
  state: HangarPanelState,
  act: {
    choose(shipId: string): void;
    letIn(shipId: string, characterId: string, allowed: boolean): void;
  },
): Rect {
  const row = ui.phone ? 48 : ROW;
  const r = {
      ...area,
      h:
        hangarPanelHeight(state) +
        (ui.phone
          ? linesOf(state).filter((line) => !("label" in line)).length * 10
          : 0),
    },
    { own } = state;
  if (!r.h) return r;
  drawPlate(ui, r, { accent: palette.blue });
  const title = drawText(ui, "HANGAR", r.x + 14, r.y + 13, {
      size: 14,
      color: palette.blue,
      tracking: 0.8,
      width: r.w - 28,
    }),
    into = state.hangars.find(({ enters }) => enters);
  if (into)
    drawText(ui, into.shipName, r.x + r.w - 14, r.y + 13, {
      ...{ size: 14, name: true, align: "right" },
      color: palette.muted,
      width: r.w - title - 40,
    });
  let y = r.y + HEAD;
  for (const line of linesOf(state)) {
    const at = { x: r.x + 10, y, w: r.w - 20, h: row };
    y += "label" in line ? LABEL : row + (ui.phone ? 8 : GAP);
    if ("label" in line)
      drawText(ui, line.label, at.x + 4, at.y + 4, {
        size: 13,
        color: palette.muted,
        width: at.w - 8,
      });
    else if ("hangar" in line) {
      const { shipId, shipName, ownerName, enters } = line.hangar;
      drawButton(
        ui,
        `hangar-into-${shipId}`,
        ownerName
          ? `${nameText(shipName)} · ${nameText(ownerName)}`
          : nameText(shipName),
        at,
        () => act.choose(shipId),
        {
          selected: enters,
          disabled: enters,
          fontSize: 15,
          a11y: {
            description: enters
              ? "The lock leads into this hangar"
              : "The lock leads into this hangar from now on",
          },
        },
      );
    } else
      drawButton(
        ui,
        `hangar-${line.icon === "lock" ? "out" : "in"}-${line.id}`,
        line.text,
        at,
        () => act.letIn(own!.shipId, line.id, line.icon !== "lock"),
        { icon: line.icon, fontSize: 15, a11y: { description: line.about } },
      );
  }
  return r;
}
