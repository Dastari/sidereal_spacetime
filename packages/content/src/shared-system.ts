import { LEGACY_SYSTEM_SEED } from "./legacy-system-seed";
import { SOLAR_SYSTEM } from "./solar-system";
import { FIRST_STAR } from "./stars";
export {
  LEGACY_SYSTEM_SEED,
  LEGACY_SYSTEM_SEED_SHA256,
} from "./legacy-system-seed";
export {
  SOLAR_SYSTEM,
  SOLAR_SYSTEM_BODY_LIMIT,
  solarBodyForLegacyKey,
} from "./solar-system";
/** r002 replaces only celestial descriptors. Historical r001 remains immutable.
 * Existing systems require the guarded server migration; login never resets rows. */
export const SHARED_SYSTEM_SEED = {
  systemId: LEGACY_SYSTEM_SEED.systemId,
  revision: 2,
  bodies: [
    ...LEGACY_SYSTEM_SEED.bodies.filter((body) => body.kind === "asteroid"),
    ...SOLAR_SYSTEM.bodies.map(
      ({ id, key, kind, appearance, x, y, height, radius, massKg, seed }) => ({
        id,
        key,
        kind,
        appearance,
        x,
        y,
        height,
        radius,
        massKg,
        seed,
      }),
    ),
  ],
};
export const SHARED_SYSTEM_SEED_SHA256 =
  "822d8146bfc803f2b47cd6a07e01ea362955096fe4e0a89325a1171754b38d4c";
/** Four dynamic rocks leave sixty active ship slots per tick in the 64-body contact island. */
export const SHARED_SYSTEM_MAX_SHIPS = 60;
/** Hard upper bound on total admitted ships (resting + active) in one star system (#361). */
export const SHARED_SYSTEM_MAX_TOTAL_SHIPS = 256;
/** What a player reads when no ship can come into the system any more (#1762). */
export const SYSTEM_FULL =
  "This star system has no room for another ship. Try again when a ship has left it.";

/** Public stock exterior payload pinned from the installed approved stock assets.
 * This identifies presentation only, never an account-private assembly or collision. */
export const SHARED_STOCK_EXTERIOR_ID =
  "stock-wayfarer-exterior:6cd837094b61bb6d1e69aefe4629cd9fa7e0f51db02fee80d203a824af756589";

// Scenic defaults for the original Helion chart. Keep the seed and persisted
// survey coordinates stable. Explicit custom appearances take precedence.
const skins = new Map<string, { original: string; skin: string }>([
  // The star of Acubens was made when the game had one star. Its kind fits a cold, blue system (#1716).
  [
    "a8c0cbf5-a9a7-59a3-91a4-46c6d1228570",
    { original: FIRST_STAR, skin: "star-white-r001" },
  ] as const,
  ...SOLAR_SYSTEM.bodies
    .filter((b) => b.key.includes("-moon-"))
    .map(
      (b, i) =>
        [
          b.id,
          {
            original: b.appearance,
            skin:
              b.key === "amethyst-moon-3"
                ? "crystal-moon-1-r010"
                : b.key === "frost-ice-moon-1"
                  ? "ice-moon-1-r002"
                  : b.key === "cinder-volcanic-moon-2"
                    ? "volcanic-moon-2-r006"
                    : i % 2
                      ? "rocky-moon-2-r001"
                      : "rocky-moon-r002",
          },
        ] as const,
    ),
]);
export function scenicBody(body: {
  id: string;
  kind: string;
  appearance: string;
  height: number;
  radius: number;
}) {
  const own = skins.get(body.id);
  return {
    appearance: own?.original === body.appearance ? own.skin : body.appearance,
    height: isBackdrop(body.kind)
      ? Math.min(body.height, -180 - 2 * body.radius)
      : body.height,
  };
}
export function isBackdrop(kind: string) {
  return kind === "planet" || kind === "moon" || kind === "star";
}
