export type WeaponDamage = "ballistic" | "laser" | "plasma";
export const WEAPON_DAMAGE: readonly WeaponDamage[] = [
  "ballistic",
  "laser",
  "plasma",
];
/**
 * Energy light is fixed by damage type, whatever faction theme the weapon wears, so a shot always
 * says what it does. The glow on the gun, its flash, projectile, impact and reload cell all use it.
 * Only a legendary weapon brings its own colour.
 */
export const ENERGY_COLOR: Readonly<Record<WeaponDamage, string>> = {
  ballistic: "#ffa63d",
  laser: "#2fdcff",
  plasma: "#ff3fd0",
};
