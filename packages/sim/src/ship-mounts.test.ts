import { describe, expect, it } from "vitest";
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import {
  MOUNT_FRAME_KINDS,
  MOUNT_FRAME_SPECS,
  SHIP_MOUNT_LIMITS,
  assertValidMountDeckId,
  assertValidMountFrameKind,
  assertValidMountId,
  assertValidMountOperationId,
  componentGridFootprint,
  isValidMountFrameKind,
  mountReceiptKey,
  mountSlotKey,
  resolveShipComponentIdForItem,
  validateComponentForMountFrame,
} from "./ship-mounts";

const catalog = buildShipComponentCatalog(4);

describe("ship-mounts pure rules", () => {
  it("builds deterministic mount slot and receipt keys and validates IDs", () => {
    expect(mountSlotKey("ship-1", "mount-reactor")).toBe(
      "ship-1/mount-reactor",
    );
    expect(mountReceiptKey("char-1", "op:install-1")).toBe(
      "char-1:op:install-1",
    );
    expect(assertValidMountId("roof_1.a")).toBe("roof_1.a");
    expect(assertValidMountDeckId("deck-0")).toBe("deck-0");
    expect(assertValidMountOperationId("op/1:a-b_c")).toBe("op/1:a-b_c");
    expect(() => mountSlotKey("", "m1")).toThrow(/Ship ID/);
    expect(() => assertValidMountId("bad id with space")).toThrow(/mount ID/);
    expect(() => assertValidMountDeckId("")).toThrow(/deck ID/);
    expect(() => assertValidMountOperationId("bad op!")).toThrow(
      /operation ID/,
    );
    expect(SHIP_MOUNT_LIMITS.maxSlotsPerShip).toBeGreaterThan(0);
  });

  it("enforces frame classes and turret 1-size-down capacity rule", () => {
    for (const kind of MOUNT_FRAME_KINDS) {
      expect(isValidMountFrameKind(kind)).toBe(true);
      expect(assertValidMountFrameKind(kind)).toBe(kind);
    }
    expect(isValidMountFrameKind("bogus.frame")).toBe(false);
    expect(() => assertValidMountFrameKind("bogus.frame")).toThrow(
      /Unsupported mount frame kind/,
    );

    expect(MOUNT_FRAME_SPECS["roof.turret.md"].maxComponentSizeClass).toBe(
      "SM",
    );
    expect(MOUNT_FRAME_SPECS["roof.turret.lg"].maxComponentSizeClass).toBe(
      "MD",
    );
    expect(MOUNT_FRAME_SPECS["roof.fixed.lg"].maxComponentSizeClass).toBe("LG");
  });

  it("validates component compatibility against socket, size, rear-only, and family", () => {
    // Compatible interior battery & built-in power-cell alias.
    const battery = validateComponentForMountFrame(
      "interior.sm",
      "battery.sm",
      catalog,
    );
    expect(battery.ok).toBe(true);
    expect(battery.componentDefinitionId).toBe("battery.sm");

    const powerCell = validateComponentForMountFrame(
      "interior.sm",
      "power-cell",
      catalog,
    );
    expect(powerCell.ok).toBe(true);
    expect(powerCell.componentDefinitionId).toBe("battery.sm");

    // Prefixed component definition IDs work cleanly.
    const prefixed = validateComponentForMountFrame(
      "interior.md",
      "component:reactor.sm",
      catalog,
    );
    expect(prefixed.ok).toBe(true);
    expect(prefixed.componentDefinitionId).toBe("reactor.sm");

    // Oversized component rejected.
    const tooLarge = validateComponentForMountFrame(
      "interior.sm",
      "reactor.lg",
      catalog,
    );
    expect(tooLarge.ok).toBe(false);
    expect(tooLarge.reason).toMatch(/exceeds frame/);

    // Turret 1-size-down: MD autocannon fits LG turret, fails MD turret.
    expect(
      validateComponentForMountFrame("roof.turret.lg", "autocannon.md", catalog)
        .ok,
    ).toBe(true);
    expect(
      validateComponentForMountFrame("roof.turret.md", "autocannon.md", catalog)
        .ok,
    ).toBe(false);
    expect(
      validateComponentForMountFrame("roof.turret.md", "autocannon.sm", catalog)
        .ok,
    ).toBe(true);

    // Rear-only XL engine rejected on face frame, accepted on rear frame.
    expect(
      validateComponentForMountFrame("hull.face.xl", "ion-drive.xl", catalog)
        .ok,
    ).toBe(false);
    expect(
      validateComponentForMountFrame("hull.rear.xl", "ion-drive.xl", catalog)
        .ok,
    ).toBe(true);

    // #1056: hull.face.* is for drives only; side guns require hull.gun.*.
    const sideGunOnDrive = validateComponentForMountFrame(
      "hull.face.sm",
      "side-cannon.sm",
      catalog,
    );
    expect(sideGunOnDrive.ok).toBe(false);
    expect(sideGunOnDrive.reason).toMatch(/This slot is for a drive/);
    expect(
      validateComponentForMountFrame("hull.face.md", "side-cannon.md", catalog)
        .ok,
    ).toBe(false);
    expect(
      validateComponentForMountFrame("hull.face.sm", "ion-drive.sm", catalog)
        .ok,
    ).toBe(true);
    expect(
      validateComponentForMountFrame("hull.gun.sm", "side-cannon.sm", catalog)
        .ok,
    ).toBe(true);
    expect(
      validateComponentForMountFrame("hull.gun.md", "side-cannon.md", catalog)
        .ok,
    ).toBe(true);
    expect(
      validateComponentForMountFrame("hull.gun.sm", "ion-drive.sm", catalog).ok,
    ).toBe(false);

    // Wrong socket/family rejected (weapon on interior frame, handheld pistol anywhere).
    expect(
      validateComponentForMountFrame("interior.md", "autocannon.sm", catalog)
        .ok,
    ).toBe(false);
    expect(
      validateComponentForMountFrame("interior.sm", "compact-pistol", catalog)
        .ok,
    ).toBe(false);
    expect(resolveShipComponentIdForItem("ship-component:radar-array.md")).toBe(
      "radar-array.md",
    );
  });

  it("derives bounded deterministic grid footprints for catalog components", () => {
    const reactor = catalog.components.find((c) => c.id === "reactor.sm")!;
    const fp = componentGridFootprint(reactor);
    expect(fp.width).toBeGreaterThanOrEqual(1);
    expect(fp.width).toBeLessThanOrEqual(4);
    expect(fp.height).toBeGreaterThanOrEqual(1);
    expect(fp.height).toBeLessThanOrEqual(4);
    expect(fp.massKg).toBe(reactor.massKg);
  });
});
