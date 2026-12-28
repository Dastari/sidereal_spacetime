import { mountNotice } from "@sidereal/canvas-ui/notice";

/** The picture has failed for some time. The message column of the game is part of that picture, so this
 * stands in a layer of its own, like the news of a new version. */
export function mountStuckNotice(reload = () => location.reload()) {
  let notice: ReturnType<typeof mountNotice> | undefined = mountNotice({
    title: "The picture stands still",
    text: "The game goes on without it. Reload to see it again. You stay where you are.",
    tone: "danger",
    actions: [
      { id: "reload", label: "Reload", action: reload, variant: "primary" },
    ],
    dismiss: () => dispose(),
  });
  const dispose = () => {
    notice?.dispose();
    notice = undefined;
  };
  return { dispose };
}
