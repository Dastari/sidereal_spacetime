import type { Light } from "@babylonjs/core/Lights/light";
import type { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

/** The walls of hyperspace light the ship: their colour, and how much of it there is, 0 to 1. */
export interface WallLight {
  readonly colour: Color3;
  readonly amount: number;
}
/** Brightness of all round light between the walls. A hull follows it much more than the star, which lies
 * in its own shadow for most of what is seen from above. */
const ROUND = 0.8;

/** What an ambient area makes of the light outside: shares of the usual, and a flash of lightning. */
export interface AreaLight {
  readonly key: number;
  readonly ambient: number;
  readonly tint: readonly [number, number, number];
  /** Added light, 0 to 1, in `hue`. */
  readonly flash: number;
  readonly hue: readonly [number, number, number];
  /** Where the flash comes from, in the scene. */
  readonly from: { readonly x: number; readonly y: number; readonly z: number };
}
/** Light on the side of a hull that faces the flash, at its brightest moment. */
const FLASH = 2.4;
const changes = (a: AreaLight | undefined): a is AreaLight =>
  !!a &&
  (a.flash > 0.001 ||
    Math.abs(a.key - 1) > 0.001 ||
    Math.abs(a.ambient - 1) > 0.001 ||
    a.tint.some((c) => Math.abs(c - 1) > 0.001));

/**
 * The lamps outside a ship take the colour of the walls for the time of a jump (#1073), and are weaker in a
 * dark area. No lamp is added, and hull materials stay frozen: they read the colour of a lamp from a buffer
 * that all of them share. The colour of a star is not touched by an area: only how much of it arrives.
 */
export function createWallLight() {
  let lamps: readonly Light[] = [],
    own:
      | {
          diffuse: Color3;
          ground?: Color3;
          up?: Vector3;
          intensity: number;
        }[]
      | undefined;
  const round = (lamp: Light) =>
    "groundColor" in lamp ? (lamp as HemisphericLight) : undefined;
  let coloured = false;
  const DARK = Color3.Black(),
    lean = new Vector3(),
    tinted = new Color3(),
    hue = new Color3();
  return {
    set(next: readonly Light[]) {
      lamps = next;
    },
    update(walls?: WallLight, area?: AreaLight) {
      const amount = walls?.amount ?? 0,
        there = changes(area) ? area : undefined;
      if (!own && !amount && !there) return;
      own ??= lamps.map((lamp) => ({
        diffuse: lamp.diffuse.clone(),
        ground: round(lamp)?.groundColor.clone(),
        up: round(lamp)?.direction.clone(),
        intensity: lamp.intensity,
      }));
      lamps.forEach((lamp, i) => {
        const { diffuse, ground, up, intensity } = own![i]!,
          dome = round(lamp);
        if (!dome || !ground || !up) {
          lamp.intensity = intensity * (there?.key ?? 1);
          // Its colour is that of the star, which others may change while no walls are there.
          if (!amount && !coloured) return void diffuse.copyFrom(lamp.diffuse);
          Color3.LerpToRef(
            diffuse,
            walls?.colour ?? diffuse,
            amount,
            lamp.diffuse,
          );
          return;
        }
        const flash = there?.flash ?? 0,
          usual = intensity * (there?.ambient ?? 1),
          round_ = usual + FLASH * flash,
          share = round_ > 0 ? (FLASH * flash) / round_ : 0;
        hue.set(...(there?.hue ?? ([1, 1, 1] as const)));
        const tint = there?.tint ?? [1, 1, 1];
        const mixed = (
          from: Color3,
          walled: number,
          to: Color3,
          flashed: Color3,
        ) => {
          tinted.set(from.r * tint[0], from.g * tint[1], from.b * tint[2]);
          Color3.LerpToRef(tinted, flashed, share, tinted);
          Color3.LerpToRef(tinted, walls?.colour ?? tinted, walled, to);
        };
        mixed(diffuse, amount, dome.diffuse, hue);
        // The dome leans towards the strike for a moment: the side away from it stays as dark as it was.
        mixed(ground, amount * 0.5, dome.groundColor, DARK);
        if (share > 0 && there) {
          const { x, y, z } = there.from;
          Vector3.LerpToRef(up, lean.set(x, y, z), share, dome.direction);
        } else dome.direction.copyFrom(up);
        dome.intensity = round_ + (ROUND - round_) * amount;
      });
      coloured = amount > 0;
      if (!amount && !there) own = undefined;
    },
  };
}
