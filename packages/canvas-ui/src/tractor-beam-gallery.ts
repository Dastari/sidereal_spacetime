import {
  TRACTOR_BEAM_LIMITS,
  snapPositionToHalfMeterGrid,
} from "@sidereal/sim/tractor-beam";
import { drawSurface } from "./kit/display/card";
import { inset } from "./kit/display/layout";
import type { KitPage } from "./kit/gallery-page";
import {
  paintTractorBeamContent,
  type TractorBeamActions,
  type TractorHeldState,
  type TractorTargetItem,
} from "./tractor-beam-window";
import type { CanvasUI } from "./toolkit";

const TARGETS: readonly TractorTargetItem[] = [
  {
    kind: "cargo_crate",
    id: "crate-1",
    name: "Deck Cargo Crate A",
    distanceM: 4.2,
    massKg: 240,
  },
  {
    kind: "salvage_container",
    id: "wreck-1",
    name: "Wren Wreck",
    distanceM: 9.6,
    massKg: 620,
  },
  {
    kind: "cargo_crate",
    id: "crate-far",
    name: "Aft Ore Crate",
    distanceM: 14.8,
    massKg: 310,
    refusal: "Out of range (14.8 / 12.0 m)",
  },
  {
    kind: "cargo_crate",
    id: "crate-heavy",
    name: "Lead Ingot Crate",
    distanceM: 3.1,
    massKg: 1720,
    refusal: "Too heavy (1720 / 1500 kg)",
  },
];

const page = (id: string, title: string, startHeld: boolean): KitPage => ({
  id,
  title,
  create(ui) {
    const state = {
      held: startHeld
        ? ({
            kind: "cargo_crate",
            id: "crate-1",
            name: "Deck Cargo Crate A",
            distanceM: 4.2,
            holdX: 3.5,
            holdY: 1.5,
            holdZ: 0,
            quarterTurns: 0,
            canSnapToGrid: true,
            snapGridX: 3.5,
            snapGridY: 1.5,
            landingValid: true,
          } satisfies TractorHeldState)
        : (undefined as TractorHeldState | undefined),
      error: "",
      notice: "",
    };
    const updateLanding = (next: TractorHeldState): TractorHeldState => {
      const dist = Math.hypot(next.holdX, next.holdY);
      const snapped = snapPositionToHalfMeterGrid(
        next.holdX,
        next.holdY,
        next.quarterTurns,
      );
      const outOfRange = dist > TRACTOR_BEAM_LIMITS.maxRangeM;
      const blocked = snapped.x >= 5.5 && snapped.y >= 1.5;
      return {
        ...next,
        distanceM: dist,
        snapGridX: snapped.x,
        snapGridY: snapped.y,
        landingValid: !outOfRange && !blocked,
        landingRefusal: outOfRange
          ? `Exceeds tractor beam range (${TRACTOR_BEAM_LIMITS.maxRangeM} m)`
          : blocked
            ? "Reserved for the station unloading beam"
            : undefined,
      };
    };
    const actions: TractorBeamActions = {
      engage(kind, targetId) {
        const target = TARGETS.find(
          (t) => t.kind === kind && t.id === targetId,
        );
        if (!target || target.refusal) {
          state.error = target?.refusal ?? "Target unavailable";
          ui.invalidate();
          return;
        }
        state.error = "";
        state.notice = "";
        state.held = updateLanding({
          kind,
          id: targetId,
          name: target.name,
          distanceM: target.distanceM,
          holdX: 3.5,
          holdY: 1.5,
          holdZ: 0,
          quarterTurns: 0,
          canSnapToGrid: kind === "cargo_crate",
        });
        ui.invalidate();
      },
      pullCloser() {
        if (!state.held) return;
        state.error = "";
        state.held = updateLanding({ ...state.held, holdX: 2.0, holdY: 0.5 });
        state.notice = "Pulled within easy reach.";
        ui.invalidate();
      },
      nudge(dx, dy) {
        if (!state.held) return;
        state.error = "";
        state.notice = "";
        state.held = updateLanding({
          ...state.held,
          holdX: state.held.holdX + dx,
          holdY: state.held.holdY + dy,
        });
        ui.invalidate();
      },
      rotate(quarterTurns) {
        if (!state.held) return;
        state.error = "";
        state.held = updateLanding({ ...state.held, quarterTurns });
        ui.invalidate();
      },
      snapToGrid() {
        if (!state.held) return;
        if (!state.held.landingValid) {
          state.error = state.held.landingRefusal ?? "Cannot set down here";
          ui.invalidate();
          return;
        }
        state.notice = `Set down at ${state.held.snapGridX?.toFixed(1)} m, ${state.held.snapGridY?.toFixed(1)} m.`;
        state.held = undefined;
        ui.invalidate();
      },
      release() {
        state.held = undefined;
        state.error = "";
        state.notice = "Tractor beam released.";
        ui.invalidate();
      },
      close() {},
    };
    return ({ area }) => {
      const w = Math.min(area.w, 540);
      const h = state.held ? 760 : 480;
      const r = { x: area.x, y: area.y, w, h };
      drawSurface(ui, r);
      const used = paintTractorBeamContent(
        ui,
        inset(r, 14),
        {
          connected: true,
          pending: false,
          mode: "aboard",
          maxRangeM: TRACTOR_BEAM_LIMITS.maxRangeM,
          maxMassKg: TRACTOR_BEAM_LIMITS.maxTargetMassKg,
          suitPowerJ: 740,
          suitMaxPowerJ: 1000,
          error: state.error,
          notice: state.notice,
          held: state.held,
          targets: TARGETS,
        },
        actions,
      );
      return Math.max(used + 36, h + 16);
    };
  },
});

export const pages: readonly KitPage[] = [
  page("choose", "Choose a target", false),
  page("hold", "Hold and set down", true),
];
