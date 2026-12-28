import { expect, test } from "vitest";
import { contrast, loadBuildColors } from "./theme-builds";
import {
  type ControlBuild,
  type ControlPart,
  type ControlVariant,
  resolveControlStyle,
  uiTheme,
  withSkin,
} from "./theme";

loadBuildColors();
const BUILDS: ControlBuild[] = ["fill", "plate", "flat", "typed"],
  VARIANTS: ControlVariant[] = [
    ...(["primary", "secondary", "ghost"] as const),
    ...(["danger", "warning", "success"] as const),
  ];
/** Every state of a control that somebody can meet. */
const CONTROL_STATES = [
  {},
  { hovered: true },
  { pressed: true },
  { selected: true },
  { selected: true, hovered: true },
  { focused: true },
  { selected: true, focused: true },
  { pending: true },
];

test("the game's own controls are lit boxes until a theme or a control says else", () => {
  for (const variant of VARIANTS) {
    const style = resolveControlStyle({ variant });
    expect(style.build).toBe("outline");
    expect(resolveControlStyle({ variant, build: "flat" }).fill).toBe("");
  }
  withSkin(
    { build: { action: "fill" }, parts: { action: { rest: "#123456" } } },
    () => {
      expect(resolveControlStyle({ variant: "secondary" }).fill).toBe(
        "#123456",
      );
      // Danger keeps its red whatever a theme paints the part with.
      expect(resolveControlStyle({ variant: "danger" }).fill).not.toBe(
        "#123456",
      );
    },
  );
  // Nothing of a theme is left behind.
  expect(resolveControlStyle({ variant: "secondary" }).build).toBe("outline");
  expect(
    resolveControlStyle({ variant: "secondary", build: "fill" }).fill,
  ).not.toBe("#123456");
});

test("letters and focus can be seen on every build in every state", () => {
  for (const build of BUILDS)
    for (const variant of VARIANTS)
      for (const state of CONTROL_STATES)
        for (const part of ["main", "row"] satisfies ControlPart[]) {
          const style = resolveControlStyle({ variant, build, part, ...state }),
            where = [build, variant, part, JSON.stringify(state)].join(" ");
          expect(
            contrast(style.text, style.ground),
            where,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            contrast(style.ring, style.ground),
            where,
          ).toBeGreaterThanOrEqual(3);
          expect(
            contrast(style.mark, style.ground),
            where,
          ).toBeGreaterThanOrEqual(3);
        }
  expect(uiTheme.build.main).toBe("outline");
});
