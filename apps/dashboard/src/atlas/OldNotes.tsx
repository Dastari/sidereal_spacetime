import { useLayoutEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { AtlasBar } from "./AtlasShell";
import { oldNotes } from "./old-notes";

export default function NotesDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const pane = dialog.current!;
    pane.showModal();
    return () => pane.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Old notes"
      className="notes-dialog"
      onCancel={close}
    >
      <AtlasBar />
      <OldNotes />
    </dialog>
  );
}

export function OldNotes() {
  const [notes] = useState(() => {
    try {
      return oldNotes(window.localStorage);
    } catch {
      return null;
    }
  });
  const keys = Object.keys(notes ?? {}).sort();
  function save() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(notes, null, 2)], { type: "application/json" }),
    );
    link.download = "sidereal-old-notes.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <section className="old-notes">
      <h1>Old notes</h1>
      <p>
        Drafts saved in this browser on this site. Downloading leaves the
        originals in place.
      </p>
      {!notes ? (
        <p role="alert">Browser storage is unavailable.</p>
      ) : !keys.length ? (
        <p>No drafts found here.</p>
      ) : (
        <>
          <button className="primary" onClick={save}>
            <Download size={18} /> Save all as JSON
          </button>
          <ul>
            {keys.map((key) => (
              <li key={key}>
                <code>{key}</code>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
