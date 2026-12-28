import type { InventoryState } from "./inventory";
import { characterEquipmentFromInventory } from "@sidereal/content/inventory";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { createCharacterPreview } from "@sidereal/render/character-preview";
import {
  type CharacterCosmetics,
  loadCharacterPreviewModule,
  wornLook,
} from "./character-sheet";
import { crewSource, crewViewport, drawCrewPreview } from "./crew-preview";
import { drawIconButton } from "./kit/display/button";
import { controlHeight } from "./kit/display/layout";
import { drawHoloFrame } from "./kit/display/stage";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

/**
 * The player's own body in any set of clothes, for trying things on. It loads
 * the portrait renderer on first use; `release` frees it when nothing shows it.
 */
export function createCrewFigure(ui: CanvasUI, id: string) {
  let preview: ReturnType<typeof createCharacterPreview> | undefined;
  let generation = 0,
    loading = false,
    failed = false,
    rotation = -0.3;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const rest = () => {
    if (idle === undefined) return;
    clearTimeout(idle);
    idle = undefined;
  };
  const release = () => {
    rest();
    generation++;
    loading = failed = false;
    preview?.dispose();
    preview = undefined;
  };
  const load = () => {
    if (preview || loading || failed) return;
    const mine = ++generation;
    loading = true;
    void loadCharacterPreviewModule()
      .then(({ createCharacterPreview }) => {
        if (mine !== generation) return;
        preview = createCharacterPreview({
          width: 360,
          height: 540,
          loadout: true,
          onInvalidate: () => {
            if (mine === generation) ui.invalidate();
          },
        });
        preview.setRotation(rotation);
        const wake = () => {
          if (mine === generation) ui.invalidate();
        };
        void preview.ready.then(wake, wake);
        loading = false;
        wake();
      })
      .catch((reason: unknown) => {
        if (mine !== generation) return;
        console.warn("Character preview could not load:", reason);
        loading = false;
        failed = true;
        ui.invalidate();
      });
  };
  const turn = (angle: number) => {
    rotation += angle;
    preview?.setRotation(rotation);
    ui.invalidate();
  };
  return {
    release,
    draw(
      r: Rect,
      items: InventoryState["items"],
      cosmetics: CharacterCosmetics | undefined,
    ) {
      load();
      rest();
      const calm = cosmetics?.reducedMotion?.() ?? false;
      const surface = crewViewport(r);
      if (preview && surface.w > 2 && surface.h > 2) {
        const held = itemDefinitionOf(
          items.find((i) => i.equipmentSlot === "hand"),
        );
        const now = performance.now() / 1000;
        try {
          preview.resize(
            Math.round(surface.w * 1.5),
            Math.round(surface.h * 1.5),
          );
          preview.setAppearance(cosmetics?.selected() ?? "crew", {
            ...wornLook(cosmetics, items),
            civilianBase: true,
            equippedComponents: characterEquipmentFromInventory(items),
            weapon: held?.pose ?? "none",
            backpack: items.some((i) => i.equipmentSlot === "back"),
            backpackStyle: "utility",
            equipmentAsset: held?.assetId,
            equipmentItem: held?.crewItemId,
          });
          preview.render(now, calm);
          if (preview.needsRender) ui.invalidate();
          else if (!calm && preview.presentationStatus === "ready")
            idle = setTimeout(
              () => ui.invalidate(),
              Math.max(1, preview.nextRenderDelayMs?.(now) ?? 34),
            );
        } catch (reason) {
          console.warn("Character preview failed:", reason);
          release();
          failed = true;
        }
      }
      drawHoloFrame(ui, r);
      const status = drawCrewPreview(
        ui,
        r,
        crewSource(preview?.canvas, preview?.presentationStatus, failed),
        calm,
        false,
      );
      if (status !== "ready") return;
      ui.drag(`${id}-turn`, "Turn the figure", surface, (dx) =>
        turn(dx * 0.015),
      );
      const h = controlHeight(ui);
      const y = r.y + r.h - h - 6;
      drawIconButton(
        ui,
        `${id}-left`,
        "rotate-ccw",
        "Turn left",
        { x: r.x + 6, y, w: h, h },
        () => turn(-0.5),
        { variant: "ghost" },
      );
      drawIconButton(
        ui,
        `${id}-right`,
        "rotate-cw",
        "Turn right",
        { x: r.x + r.w - h - 6, y, w: h, h },
        () => turn(0.5),
        { variant: "ghost" },
      );
    },
  };
}
