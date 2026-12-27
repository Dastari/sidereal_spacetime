import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import type { GameUIState } from "../index";
import { assignmentPage, waitingForShip } from "./assignment";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("keeps chat and menu below the assignment notice and yields to the deck", () => {
  const s = {
    awaitingShip: true,
    error: "",
    modelStatus: "",
    seated: false,
    interior: false,
    receipts: 0,
    pending: false,
    vistaId: "",
    reducedMotion: false,
    reducedFlash: false,
    destinations: [],
    hasActor: true,
    connected: true,
    status: "ready",
    actorName: "Crew",
    shipName: "No ship assigned",
    contextNotice: {
      title: "No ship assigned",
      lines: ["Your character and personal kit are safe."],
    },
  } satisfies GameUIState;
  expect(waitingForShip(s)).toBe(true);
  expect(waitingForShip({ ...s, stationAboard: true })).toBe(false);
  expect(waitingForShip({ ...s, interior: true })).toBe(false);
  expect(waitingForShip({ ...s, awaitingShip: false })).toBe(false);
  for (const [w, h] of [
    [390, 844],
    [844, 390],
    [640, 900],
  ]) {
    const f = kitFixture(w, h),
      chat = vi.fn(),
      menu = vi.fn();
    f.ui.draw = () => assignmentPage(f.ui, s, menu, chat);
    f.paint();
    const note = f.find("assignment-notes-scroll").rect;
    for (const id of ["open-chat", "menu"]) {
      const r = f.find(id).rect;
      expect(r.y).toBeGreaterThan(note.y + note.h);
      expect(r.h).toBeGreaterThanOrEqual(48);
      f.click(id);
    }
    expect(chat).toHaveBeenCalledOnce();
    expect(menu).toHaveBeenCalledOnce();
  }
});
