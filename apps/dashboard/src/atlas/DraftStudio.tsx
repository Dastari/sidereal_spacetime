import { AtlasBar, useDraftGuard } from "./AtlasShell";
import {
  useEffect,
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Plus, Download, Save, Trash2, Copy } from "lucide-react";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import "./workbench.css";
import { ATLAS_DRAFT_PREFIX as prefix } from "./old-notes";
const CrewStudio = lazy(() => import("./CrewStudio"));
type Draft = {
  id: string;
  mode: "crew";
  name: string;
  look: CrewAppearance;
};
function empty(): Draft {
  return { id: "", mode: "crew", name: "", look: { outfit: "captain" } };
}
function load() {
  const drafts: Draft[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const d = JSON.parse(localStorage.getItem(key)!) as Draft;
      if (
        d &&
        key === prefix + d.id &&
        d.mode === "crew" &&
        typeof d.name === "string" &&
        typeof d.look === "object" &&
        d.look
      )
        drafts.push(d);
    }
    return { drafts, error: "" };
  } catch {
    return {
      drafts,
      error:
        "Some browser drafts could not be read. Export your work before closing.",
    };
  }
}
export default function DraftStudio({
  arena,
  setArena,
  close,
}: {
  arena: boolean;
  setArena: (on: boolean) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const [library, setLibrary] = useState(load);
  const [draft, set] = useState(empty);
  const [dirty, mark] = useState(false);
  const [status, note] = useState(library.error);
  const edit = (d: Partial<Draft>) => {
    set({ ...draft, ...d });
    mark(true);
    note("");
  };
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useDraftGuard(dirty);
  const allow = () => !dirty || confirm("Discard unsaved changes?");
  function open(next: Draft) {
    if (allow()) {
      set(next);
      mark(false);
      note("");
    }
  }
  function save() {
    try {
      const next = {
        ...draft,
        name: draft.name.trim(),
        id:
          draft.id ||
          Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
            v.toString(16).padStart(2, "0"),
          ).join(""),
      };
      localStorage.setItem(prefix + next.id, JSON.stringify(next));
      set(next);
      mark(false);
      setLibrary(load());
      note("Saved in this browser.");
    } catch {
      note("Save failed. Export a copy before closing.");
    }
  }
  function remove() {
    if (!confirm("Delete this local draft?")) return;
    try {
      localStorage.removeItem(prefix + draft.id);
      setLibrary(load());
      set(empty());
      mark(false);
      note("");
    } catch {
      note("Could not delete this local draft.");
    }
  }
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(
        [JSON.stringify({ schema: "sidereal.atlas.draft.v1", draft }, null, 2)],
        { type: "application/json" },
      ),
    );
    a.download = (draft.name || "crew") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const saved = library.drafts;
  return createPortal(
    <dialog
      ref={dialog}
      aria-label={arena ? "Motion arena" : "Crew wardrobe"}
      className={arena ? "wb-studio wb-arena" : "wb-studio"}
      onCancel={(e) => {
        e.preventDefault();
        if (arena) setArena(false);
        else close();
      }}
    >
      <AtlasBar>
        {arena ? (
          <span>1 m grid · Local preview · Live character unchanged</span>
        ) : (
          <>
            {" "}
            <span role="status">
              {status || (dirty ? "Unsaved changes" : "Local drafts")}
            </span>
            <button onClick={download}>
              <Download />
              Export JSON
            </button>
            <button
              className="wb-save"
              disabled={!draft.name.trim() || !dirty}
              onClick={save}
            >
              <Save />
              Save draft
            </button>
          </>
        )}
      </AtlasBar>
      <div className="wb-list">
        <label>
          Name
          <input
            placeholder="Name this character"
            maxLength={100}
            value={draft.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </label>
        <h3>Saved here · {saved.length}</h3>
        <button onClick={() => open(empty())}>
          <Plus />
          New draft
        </button>
        {saved.map((d) => (
          <button
            key={d.id}
            aria-pressed={draft.id === d.id}
            onClick={() => open(d)}
          >
            {d.name}
          </button>
        ))}
        {draft.id && (
          <div className="wb-row">
            <button
              onClick={() => edit({ id: "", name: draft.name + " copy" })}
            >
              <Copy />
              Duplicate
            </button>
            <button onClick={remove}>
              <Trash2 />
              Delete
            </button>
          </div>
        )}
        <p>Drafts stay in this browser. Export a copy to share them.</p>
      </div>
      <Suspense fallback={<p>Opening wardrobe…</p>}>
        <CrewStudio
          arena={arena}
          look={draft.look}
          change={(look) => edit({ look })}
        />
      </Suspense>
    </dialog>,
    document.body,
  );
}
