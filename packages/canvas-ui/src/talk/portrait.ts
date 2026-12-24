import type {
  CharacterPreviewAppearance,
  createCharacterPreview,
} from "@sidereal/render/character-preview";
import { createCrewTalk, type CrewTalk } from "@sidereal/render/crew/crew-talk";
import { loadCharacterPreviewModule } from "../character-sheet";
import type { GlassMediaSource } from "../glass-media";
import type { Rect } from "../layout";
import { plainText, type TalkView } from "./view";

type Preview = ReturnType<typeof createCharacterPreview>;
/** The head of whoever talks, in their own body and clothes. It exists only while a talk is open. */
export function createTalkPortrait(options: {
  look(view: TalkView): CharacterPreviewAppearance;
  readonly still: () => boolean;
  readonly changed: () => void;
}) {
  let preview: Preview | undefined,
    loading = false,
    failed = false,
    gone = false;
  function load() {
    if (loading || preview || failed) return;
    loading = true;
    loadCharacterPreviewModule()
      .then(({ createCharacterPreview }) => {
        if (gone) return;
        preview = createCharacterPreview({ onInvalidate: options.changed });
        preview.focusTalk();
        // Half turned to the player, whose answers are on the right.
        preview.setRotation(0.12);
        options.changed();
      })
      .catch((reason: unknown) => {
        console.warn("Portrait of the talk failed:", reason);
        failed = true;
        options.changed();
      })
      .finally(() => (loading = false));
  }
  let reported: string | undefined,
    voice: { talk: CrewTalk; key: string; seconds: number } | undefined;
  /** The mouth follows the letters that are out, and the mood comes with the words. */
  function speak(
    face: NonNullable<Preview["face"]>,
    view: TalkView,
    letters: number,
    seconds: number,
  ) {
    voice ??= { talk: createCrewTalk(face), key: "", seconds };
    const { talk } = voice;
    if (voice.key !== view.key) {
      voice.key = view.key;
      talk.setMood(view.mood);
      talk.say(plainText(view.parts));
    }
    talk.letters(letters);
    talk.step(Math.min(0.1, seconds - voice.seconds), options.still());
    voice.seconds = seconds;
  }
  return {
    source(size: Rect, letters: number, view: TalkView): GlassMediaSource {
      gone = false;
      load();
      if (failed || preview?.status === "error") {
        if (preview?.error && preview.error !== reported)
          console.warn("Portrait of the talk failed:", preview.error);
        reported = preview?.error;
        return { status: "empty", fallback: view.name.slice(0, 1) };
      }
      if (!preview) return { status: "pending" };
      const seconds = performance.now() / 1000;
      preview.resize(size.w * 1.5, size.h * 1.5);
      preview.setAppearance("crew", options.look(view));
      if (preview.face) speak(preview.face, view, letters, seconds);
      preview.render(seconds, options.still());
      return preview.presentationStatus === "ready"
        ? { status: "ready", image: preview.canvas, fit: "cover" }
        : { status: "pending" };
    },
    get ready() {
      return preview?.presentationStatus === "ready";
    },
    dispose() {
      gone = true;
      preview?.dispose();
      preview = voice = undefined;
      failed = false;
    },
  };
}
