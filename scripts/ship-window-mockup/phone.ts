/** The phone has pages of its own: the ship on top, one list below it, one thing at a time. */
import {
  drawBottomTabBar,
  type NavItem,
} from "../../packages/canvas-ui/src/kit/overlays/tabs";
import { palette, type CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  button,
  capacitorBlock,
  ENERGY,
  facts,
  fill,
  go,
  icon,
  IVORY,
  kindsShown,
  kindState,
  LIGHT,
  n,
  nameOf,
  para,
  partPicture,
  press,
  S,
  say,
  toneInk,
  told,
  troubled,
  capacitor,
  bar,
} from "./common";
import { drawShip, placeShip } from "./map";
import { search } from "./pieces";
import { DOES, GROUPS, ofKind, parts } from "./ship";
import type { KitIcon } from "../../packages/canvas-ui/src/kit/display/icon";

export function drawPhone(ui: CanvasUI) {
  const W = ui.width,
    H = ui.height,
    x = 16,
    w = W - 32,
    end = H - 68;
  ui.windowFrame(
    "ship",
    "Ship · MINOTS",
    { x: 0, y: 0, w: W, h: H },
    true,
    () => {},
    () => {},
    { touch: true },
  );
  const chosen = S.kind ? ofKind(S.kind) : [],
    lit = chosen.length
      ? chosen
      : S.group === "all"
        ? []
        : parts.filter((p) => kindsShown().includes(p.kind));
  const map = {
      x: 0,
      y: 48,
      w: W,
      h: chosen.length ? 232 : S.group === "all" ? 196 : 214,
    },
    one = chosen.length === 1 ? chosen[0]!.box : undefined;
  if (S.tab === "Power") {
    drawShip(
      ui,
      map,
      {
        layer: "inside",
        lit: [
          { id: "reactor-p" },
          { id: "reactor-s" },
          { id: "battery" },
          { id: "capacitor", color: ENERGY, strong: true },
        ],
      },
      placeShip({ ...map, x: 10, w: W - 20 }),
    );
    let y = 276;
    [
      ["In use", "7%"],
      ["To spare", "3,353 kW"],
      ["Battery", "40 min"],
    ].forEach(([a, b], i) => {
      const cx = x + (i * w) / 3;
      say(ui, a!, cx, y, 15, palette.muted);
      say(ui, b!, cx, y + 20, 24);
    });
    y += 70;
    say(ui, "CAPACITOR", x, y, 17);
    capacitorBlock(ui, x, y + 30, w);
  } else {
    const inside =
      lit.filter((p) => p.attach === "interior").length > lit.length / 2;
    drawShip(
      ui,
      map,
      {
        layer: inside ? "inside" : "roof",
        lit: lit.length
          ? lit.map((p) => ({ id: p.id, strong: chosen.length > 0 }))
          : undefined,
      },
      placeShip(
        { ...map, x: 10, w: W - 20 },
        one ? 1.9 : 1,
        one
          ? [(one[0] + one[2]) / 2 + 1, (one[1] + one[3]) / 2 + 2]
          : undefined,
      ),
    );
    let y = map.y + map.h + 8;
    const back = (words: string, run: () => void) => {
      press(ui, "ship-back", words, { x: 0, y, w: W, h: 44 }, run);
      icon(ui, "chevron-left", x - 4, y + 11, 22, LIGHT);
      say(ui, words, x + 24, y + 12, 18, LIGHT);
      y += 48;
    };
    if (chosen.length) {
      back(GROUPS.find((g) => g.id === S.group)!.name, () =>
        go(ui, { kind: "" }),
      );
      const p = chosen[0]!,
        t = told(p);
      partPicture(ui, S.kind, { x, y, w: 84, h: 84 });
      const h = para(
        ui,
        nameOf(S.kind),
        x + 98,
        y + 6,
        w - 98,
        21,
        palette.text,
        2,
      );
      say(ui, t.words, x + 98, y + 12 + h, 17, toneInk(t.tone));
      y += 100;
      icon(ui, "locate", x, y + 2, 20, LIGHT);
      y += para(ui, p.place + ".", x + 30, y, w - 30, 18, palette.text, 3) + 12;
      y += para(ui, DOES[S.kind]!, x, y, w, 16) + 14;
      for (const [a, b] of facts(S.kind)) {
        say(ui, a, x, y, 16, palette.muted);
        say(ui, b, W - x, y, 16, palette.text, {
          align: "right",
          width: w - 80,
        });
        y += 28;
      }
      button(
        ui,
        "ship-show",
        "Show me",
        x,
        end - 60,
        w * 0.6 - 6,
        50,
        () => {},
        { variant: "primary", icon: "eye" },
      );
      button(
        ui,
        "ship-switch",
        "Switch off",
        x + w * 0.6 + 6,
        end - 60,
        w * 0.4 - 6,
        50,
        () => {},
      );
    } else if (S.group !== "all") {
      back("All parts", () => go(ui, { group: "all" }));
      say(ui, GROUPS.find((g) => g.id === S.group)!.name, x, y - 2, 22);
      y += 36;
      for (const kind of kindsShown()) {
        const s = kindState(kind),
          rows = ofKind(kind);
        press(ui, `ship-kind-${kind}`, nameOf(kind), { x, y, w, h: 78 }, () =>
          go(ui, { kind }),
        );
        fill(ui, { x, y, w, h: 78 }, "#18285d");
        partPicture(ui, kind, { x: x + 8, y: y + 8, w: 62, h: 62 });
        say(ui, nameOf(kind), x + 82, y + 10, 17, palette.text, {
          width: w - 120,
        });
        say(ui, s.words, x + 82, y + 32, 15, toneInk(s.tone));
        say(
          ui,
          rows[0]!.place.replace(/, (above|at the) .*/, ""),
          x + 82,
          y + 52,
          15,
          palette.muted,
          { width: w - 120 },
        );
        icon(ui, "chevron-right", W - x - 28, y + 28, 22, palette.muted);
        y += 86;
      }
    } else {
      search(ui, x, y - 4, w);
      y += 46;
      for (const g of GROUPS) {
        const own = parts.filter((p) => p.group === g.id),
          bad = own.some((p) => troubled().includes(p.id));
        press(ui, `ship-group-${g.id}`, g.name, { x, y, w, h: 44 }, () =>
          go(ui, { group: g.id }),
        );
        fill(ui, { x, y, w, h: 44 }, "#18285d");
        icon(ui, g.icon as KitIcon, x + 12, y + 11, 24, LIGHT);
        say(ui, g.name, x + 50, y + 13, 18);
        say(
          ui,
          String(own.length),
          W - x - 40,
          y + 14,
          16,
          bad ? "#ff6076" : palette.muted,
          { align: "right" },
        );
        icon(ui, "chevron-right", W - x - 30, y + 12, 22, palette.muted);
        y += 47;
      }
      const c = capacitor();
      icon(ui, "bolt", x, y + 6, 24, ENERGY);
      say(ui, "Capacitor", x + 32, y + 9, 17);
      bar(ui, { x: x + 122, y: y + 13, w: w - 190, h: 12 }, c.share, ENERGY, 5);
      say(ui, `${n(c.share * 100)}%`, W - x, y + 8, 18, ENERGY, {
        align: "right",
      });
    }
  }
  drawBottomTabBar(
    ui,
    "ship-nav",
    { x: 0, y: H - 64, w: W, h: 64 },
    {
      items: [
        ["Overview", "ship"],
        ["Systems", "wrench"],
        ["Propulsion", "thruster"],
        ["Power", "bolt"],
        ["Heat", "snowflake"],
        ["Signature", "eye"],
      ].map(([id, i]) => ({
        id: id!,
        label: id!,
        icon: ((u, box, color) =>
          icon(u, i as KitIcon, box.x, box.y, box.w, color)) as NavItem["icon"],
      })),
      value: S.tab,
      change: (tab) => go(ui, { tab }),
    },
  );
  void IVORY;
}
