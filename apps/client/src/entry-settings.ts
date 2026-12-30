/** The settings on the pages before the game. They change what this browser keeps, and a world that
 * is already loaded as well. */
import {
  ANTIALIASING_STORAGE_KEY,
  normalizeAntialiasing,
  type AntialiasingSnapshot,
} from "@sidereal/render/antialiasing-settings";
import {
  normalizeGraphics,
  readGraphics,
  writeGraphics,
} from "@sidereal/render/graphics-settings-data";
import {
  LOCAL_LIGHT_STORAGE_KEY,
  normalizeLocalLightLimit,
} from "@sidereal/render/local-light-budget";
import { LIGHTS, SMOOTHING } from "@sidereal/render/quality-presets";
import { qualitySession } from "@sidereal/render/quality-session";
import {
  lessMotion,
  savedFloorDirections,
  saveFloorDirections,
  savedLabels,
  savedScale,
  saveLabels,
  saveLessMotion,
  saveScale,
} from "@sidereal/canvas-ui/settings";
import type { SettingsProps } from "@sidereal/canvas-ui/settings/pages";
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import { createSystemMenu } from "@sidereal/canvas-ui/system-menu";
import { defaults, entryAudio } from "./audio-session";
import { readIdeas, writeIdeas } from "./ideas";
import { playerControls } from "./player-input";
import { readReducedFlash, writeReducedFlash } from "./reduced-flash";
import { readEffectAmount, writeEffectAmount } from "./screen-effects";
import { settingsChanged } from "./settings-news";
import { readStationChatter, writeStationChatter } from "./station-chatter";
import { readWindowColours, writeWindowColours } from "./window-colours";

/** What a loaded world draws with. It keeps the same values in this browser itself. */
export interface LiveGraphics {
  readonly picture: SettingsProps["display"]["picture"];
  readonly graphics: SettingsProps["graphics"];
}
type Store = Pick<Storage, "getItem" | "setItem">;
const nothing = { getItem: () => null, setItem() {} };
export const deviceStore = (): Store => {
  try {
    return globalThis.localStorage ?? nothing;
  } catch {
    return nothing; // Blocked in this browser.
  }
};

/** The picture without a world: the next one begins with it. */
export function storedGraphics(store: Store): LiveGraphics {
  const read = (key: string) => {
      try {
        return JSON.parse(store.getItem(key) ?? "null") as unknown;
      } catch {
        return null;
      }
    },
    write = (key: string, value: unknown) => {
      try {
        store.setItem(key, JSON.stringify(value));
      } catch {
        // Storage is full or blocked: there is nothing here to hold the choice.
      }
    };
  // Read again each time, as it is at the start of a world.
  const session = qualitySession(store),
    { initial } = session,
    picture = readGraphics(store),
    lights = normalizeLocalLightLimit(
      read(LOCAL_LIGHT_STORAGE_KEY),
      LIGHTS[initial.preset],
    ),
    requested = normalizeAntialiasing(
      read(ANTIALIASING_STORAGE_KEY),
      SMOOTHING[initial.preset],
    );
  const state: AntialiasingSnapshot = {
    requested,
    effective: {
      ...{ mode: requested.mode, samples: requested.samples },
      ...{ renderScale: 1, fxaa: requested.mode === "fxaa" },
    },
    pending: false,
  };
  return {
    picture: {
      value: picture,
      set: (patch) => writeGraphics(store, normalizeGraphics(patch, picture)),
    },
    graphics: {
      quality: () =>
        session.menu(
          initial,
          (patch) => void session.edit(patch, initial, false),
          initial.renderScale,
        ),
      lights,
      setLights: (limit) => write(LOCAL_LIGHT_STORAGE_KEY, limit),
      smoothing: {
        state,
        set: (patch) =>
          write(
            ANTIALIASING_STORAGE_KEY,
            normalizeAntialiasing(patch, requested),
          ),
      },
    },
  };
}

export interface EntrySettingsActions {
  readonly close: () => void;
  readonly invalidate: () => void;
  readonly live?: () => LiveGraphics | undefined;
  readonly account?: SettingsProps["account"];
}
export function openEntrySettings({
  close,
  invalidate,
  live,
  account = {},
}: EntrySettingsActions): CanvasServiceView {
  /** Saves, tells a loaded game, and paints again. */
  const then =
    <T>(save: (value: T) => void) =>
    (value: T) => {
      save(value);
      settingsChanged();
      invalidate();
    };
  const props = (): SettingsProps => {
    const { picture, graphics } = live?.() ?? storedGraphics(deviceStore());
    const { quality, setLights, smoothing } = graphics;
    return {
      display: {
        picture: picture && {
          value: picture.value,
          set: picture.set && then(picture.set),
        },
        scale: { value: savedScale(), set: then(saveScale) },
        looks: { value: readWindowColours(), set: then(writeWindowColours) },
        labels: { value: savedLabels(), set: then(saveLabels) },
        chatter: {
          value: readStationChatter(),
          set: then(writeStationChatter),
        },
        ideas: { value: readIdeas(), set: then(writeIdeas) },
      },
      graphics: {
        ...graphics,
        quality: () => {
          const now = quality?.();
          return now && { ...now, change: then(now.change) };
        },
        setLights: setLights && then(setLights),
        smoothing: smoothing && {
          state: smoothing.state,
          set: then((patch) => smoothing.set(patch)),
        },
      },
      sound: {
        ...{ mix: entryAudio.mix(), usual: defaults },
        set: then((patch) => entryAudio.set(patch)),
      },
      floorDirections: {
        value: savedFloorDirections(),
        set: then(saveFloorDirections),
      },
      comfort: {
        motion: { value: lessMotion(), set: then(saveLessMotion) },
        flash: {
          value: readReducedFlash() ?? lessMotion(),
          set: then(writeReducedFlash),
        },
        effects: { value: readEffectAmount(), set: then(writeEffectAmount) },
      },
      account,
    };
  };
  let menu: ReturnType<typeof createSystemMenu> | undefined;
  return {
    draw(ui) {
      menu ??= createSystemMenu(ui);
      menu.draw({ ...props(), close, controls: playerControls });
    },
    close() {
      close();
      return true;
    },
    scroll: (delta) => menu?.scroll(delta) ?? false,
  };
}
