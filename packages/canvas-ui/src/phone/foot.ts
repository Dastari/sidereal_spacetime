import { accessPrompt, warnings } from "./access";
import {
  itemDefinitionOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import { thumbButton, thumbWords } from "../kit/phone/thumb";
import { actionText, nameText, textWidth } from "../kit/display/text";
import type { CanvasUI } from "../toolkit";
import {
  instruments,
  ownPlace,
  pads,
  press,
  rect,
  stripOnTop,
  trigger,
  type Play,
} from "./play";
import { outside, selectedRect, suitReadings } from "./outside";
import { roundedHealth } from "../eva-reserves";
import type { GameUIState } from "../index";
import { isCarried } from "../inventory";
import { isMedkit } from "../medkit-hud";
const pickers = new WeakMap<CanvasUI, string>();
export const pickerOpen = (ui: CanvasUI) => !!pickers.get(ui);
export function playing(s: GameUIState) {
  return (
    (s.eva ? !s.seated : s.seated ? !!s.shipHud : s.interior) &&
    !s.resting &&
    !s.objectMenuAt &&
    !s.objectDetails?.placement &&
    !s.airlock &&
    !s.offer &&
    s.vitals?.state !== "downed"
  );
}
/** Only bare verbs still need an object. The offered action may already
 * include a name, a price, or the role of the selected seat. */
export function useLabel(label: string, name: string) {
  return /^(open|use|read|take|pick up|inspect|search|close|talk to|talk with|sit on)$/i.test(
    label,
  )
    ? actionText(label, name)
    : label;
}
export function foot(p: Play) {
  const { state: s, actions, ui, controls, tip } = p;
  const gun = s.combat,
    armed = !!gun?.enabled,
    v = s.vitals,
    life = roundedHealth(v),
    oxygen = s.suit?.reserves?.oxygenLitres;
  const a = instruments(
    p,
    {
      ...{ sign: "heart", text: String(life?.current ?? "–") },
      part: v ? v.health / v.maxHealth : undefined,
    },
    s.eva
      ? suitReadings(s)
      : [
          {
            icon: "oxygen",
            text: oxygen
              ? Math.round((100 * oxygen.current) / oxygen.max) + "%"
              : "–",
            part: oxygen ? oxygen.current / oxygen.max : undefined,
          },
          armed
            ? {
                ...{ icon: "rifle", text: gun.energy + "/" + gun.capacity },
                ...{ part: gun.energy / gun.capacity, pieces: true },
              }
            : { icon: "hand", text: "Free" },
        ],
  );
  const { leftHanded, touchSize } = controls.bindings.settings;
  const thumbs = pads(a, leftHanded, touchSize),
    { corner, reflect, fire } = thumbs;
  const b = a.y + a.h,
    right = a.x + a.w,
    tall = a.h > a.w;
  const raw = s.inventory;
  const weapons =
    raw?.items
      .filter((item) => isCarried(raw, item) && weaponDefinitionOf(item))
      .map((item) => ({
        item,
        slot: raw.hotbar.find((h) => h.itemId === item.id)?.slot,
      })) ?? [];
  function equip({ item, slot }: (typeof weapons)[number]) {
    if (s.pending) return;
    if (slot !== undefined) actions.inventory?.activateHotbar(slot);
    else if (!item.equipmentSlot) actions.inventory?.equipItem(item.id);
  }
  const choose = (key = "") => {
    pickers.set(ui, key);
    ui.invalidate();
  };
  const picker = pickers.get(ui);
  if (picker) {
    const options =
      picker === "swap"
        ? [
            ...weapons
              .filter(({ item }) => !item.equipmentSlot)
              .slice(0, 7)
              .map(({ item, slot }) => ({
                label: nameText(
                  itemDefinitionOf(item)?.name ?? item.definitionId,
                ),
                run: () => equip({ item, slot }),
              })),
            {
              label: armed ? "Stow" : "Draw",
              run: () => press(controls, "combat"),
            },
          ]
        : [0, 1].map((i) => ({
            label: nameText(
              itemDefinitionOf(p.quick?.(i))?.name ?? "Quick " + (i + 1),
            ),
            run: () => press(controls, i ? "quick-2" : "quick-1"),
          }));
    const w = Math.min(150, (a.w - 10) / 2);
    options.forEach(({ label, run }, i) =>
      thumbWords(
        ui,
        "phone-pick-" + i,
        label,
        reflect(
          rect(
            picker === "swap"
              ? right - w - (i % 2) * (w + 10)
              : a.x + i * (w + 10),
            b - 114 - 56 * Math.floor(i / 2),
            w,
            48,
          ),
        ),
        () => {
          choose();
          run();
        },
        { size: 15 },
      ),
    );
    thumbWords(
      ui,
      "phone-dismiss",
      "Back",
      reflect(rect(picker === "swap" ? right - w : a.x, b - 55, w, 48)),
      () => choose(),
      { icon: "arrow-left" },
    );
    return;
  }
  accessPrompt(ui, s, tip);
  const row = !s.pending && tip?.rows.find((r) => r.allowed),
    strip = selectedRect(p, a, !!row),
    /** On a short phone the thumbs leave no room for the door between them and the own place. */
    doorOver = !!row && armed && stripOnTop(ui, a),
    floor = ownPlace(ui).y - (doorOver ? 58 : 0),
    // Under the row of the chat and the lift.
    under = a.y + 114 + (strip && stripOnTop(ui, a) ? 62 : 0);
  warnings(
    ui,
    s,
    p.say,
    tall
      ? rect(a.x, under, a.w, Math.min(112, floor - under))
      : // Outside its drift stands beside the chat.
        rect(
          a.x + (s.eva ? 274 : 146),
          a.y + 58,
          a.w - (s.eva ? 284 : 156),
          90,
        ),
    undefined,
    p.goal,
  );
  if (armed) {
    const reloadTimer =
      gun.reload && gun.reload.until > ui.now
        ? { startedAt: gun.reload.startedAt, readyAt: gun.reload.until }
        : undefined;
    trigger(p, fire, reloadTimer);
    thumbButton(
      ui,
      "phone-reload",
      // Outside the suit has the readings, so the rounds stand here.
      s.eva ? gun.energy + "/" + gun.capacity : "Reload",
      "refresh",
      corner(150, 69, 60, 56),
      () => press(controls, "reload"),
      { timer: reloadTimer },
    );
  }
  const vault = !!s.vaultPrompt;
  if (s.eva) outside(p, a, thumbs, strip);
  else
    thumbButton(
      ui,
      "phone-crouch",
      vault ? "Vault" : "Crouch",
      vault ? "arrow-up" : "arrow-down",
      corner(150, 133, 60, 56),
      () => press(controls, vault ? "climb" : "crouch"),
    );
  thumbButton(
    ui,
    "phone-swap",
    armed ? "Swap" : "Draw",
    armed ? "arrow-left-right" : "guns",
    corner(75, 159, 68, 54),
    () => {
      const next = weapons.find(
        (w) =>
          !w.item.equipmentSlot && w.item.definitionId !== gun?.definitionId,
      );
      if (armed && next && actions.inventory) equip(next);
      else press(controls, "combat");
    },
    { hold: () => choose("swap") },
  );
  if (s.lamp || s.nightVision)
    thumbButton(
      ui,
      "phone-lamp",
      s.lamp ? "Light" : "Vision",
      s.lamp ? "spotlight" : "eye",
      reflect(rect(a.x, b - 194, 64, 54)),
      () => press(controls, s.lamp ? "lamp" : "night-vision"),
      {
        hold: s.nightVision ? () => press(controls, "night-vision") : undefined,
      },
    );
  if (raw) {
    const kit = p.quick?.(0);
    const m = s.inventory?.medkit;
    const kitTimer =
      kit && isMedkit(kit.definitionId)
        ? m?.use && m.use.finishAt > m.use.startedAt
          ? { startedAt: m.use.startedAt, readyAt: m.use.finishAt }
          : m?.wait && m.wait.readyAt > m.wait.startedAt
            ? { startedAt: m.wait.startedAt, readyAt: m.wait.readyAt }
            : undefined
        : undefined;
    thumbButton(
      ui,
      "phone-kit",
      kit?.definitionId === "medkit" ? "Kit ×" + kit.quantity : "Quick 1",
      "heart",
      reflect(rect(a.x + 72, b - 194, 66, 54)),
      () => press(controls, "quick-1"),
      { hold: () => choose("quick"), timer: kitTimer },
    );
  }
  if (tip && row) {
    const label = useLabel(row.label, tip.name);
    const desired = Math.ceil(textWidth(ui, label, 16, "label")) + 30;
    const available = armed ? (tall ? a.w : a.w - 318) : a.w - 153;
    const width = Math.min(
      Math.max(armed ? 208 : 161, desired),
      available,
      320,
    );
    const box = armed
      ? rect(
          tall ? a.x + (a.w - width) / 2 : right - 162 - width,
          doorOver ? floor + 2 : tall ? b - 256 : b - 58,
          width,
          52,
        )
      : rect(right - width, b - 68, width, 60);
    thumbWords(
      ui,
      "phone-use",
      label,
      reflect(box),
      () => actions.objectAction?.(row.id),
      { lit: true },
    );
  }
}
