import {
  useEffect,
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Plus,
  Download,
  Save,
  Trash2,
  BookOpen,
  Footprints,
  Shirt,
  Copy,
} from "lucide-react";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import "./workbench.css";
const CrewStudio = lazy(() => import("./CrewStudio"));
const modes = {
  crew: "Crew wardrobe",
  npcs: "NPC editor",
  quests: "Quest editor",
};
type Mode = keyof typeof modes;
type Draft = {
  id: string;
  mode: Mode;
  name: string;
  location: string;
  summary: string;
  look: CrewAppearance;
  giver: string;
  objectives: string;
  reward: string;
};
function empty(mode: Mode): Draft {
  return {
    id: "",
    mode,
    name: "",
    location: "",
    summary: "",
    look: { outfit: "captain" },
    giver: "",
    objectives: "",
    reward: "",
  };
}
const prefix = "sidereal.atlas.drafts.v1.";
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
        Object.hasOwn(modes, d.mode) &&
        ["name", "objectives", "summary", "reward", "location", "giver"].every(
          (k) => typeof d[k as keyof Draft] === "string",
        ) &&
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
  mode,
  arena,
  setArena,
  close,
}: {
  mode: Mode;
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
  const [draft, set] = useState(() => empty(mode));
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
      set(empty(mode));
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
    a.download = (draft.name || mode) + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const quest = mode === "quests";
  const actors = library.drafts.filter((d) => d.mode === "npcs");
  const looks = library.drafts.filter((d) => d.mode === "crew");
  const saved = library.drafts.filter((d) => d.mode === mode);
  return createPortal(
    <dialog
      ref={dialog}
      aria-label={arena ? "Motion arena" : modes[mode]}
      className={arena ? "wb-studio wb-arena" : "wb-studio"}
      onCancel={(e) => {
        e.preventDefault();
        if (arena) setArena(false);
        else if (allow()) close();
      }}
    >
      <div className="wb-head">
        <button
          onClick={() => {
            if (allow()) close();
          }}
        >
          <ArrowLeft />
          Atlas
        </button>
        <h2>{arena ? "Motion arena" : modes[mode]}</h2>
        {mode === "crew" && (
          <button onClick={() => setArena(!arena)}>
            {arena ? (
              <>
                <Shirt /> Crew wardrobe
              </>
            ) : (
              <>
                <Footprints /> Motion arena
              </>
            )}
          </button>
        )}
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
      </div>
      <div className="wb-list">
        <label>
          {quest ? "Quest title" : "Name"}
          <input
            placeholder={quest ? "Name this quest" : "Name this character"}
            maxLength={100}
            value={draft.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </label>
        {mode === "npcs" && (
          <>
            <label>
              Posting
              <input
                placeholder="Station, deck or role"
                value={draft.location}
                onChange={(e) => edit({ location: e.target.value })}
              />
            </label>
            {looks.length > 0 && (
              <label>
                Use saved wardrobe
                <select
                  value=""
                  onChange={(e) => {
                    const d = looks.find((a) => a.id === e.target.value);
                    if (d) edit({ look: d.look });
                  }}
                >
                  <option value="">Copy appearance…</option>
                  {looks.map((d) => (
                    <option value={d.id} key={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Greeting
              <textarea
                rows={4}
                value={draft.summary}
                onChange={(e) => edit({ summary: e.target.value })}
              />
            </label>
          </>
        )}
        <h3>Saved here · {saved.length}</h3>
        <button onClick={() => open(empty(mode))}>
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
      {quest ? (
        <>
          <div className="wb-story">
            <h3>
              <BookOpen />
              Mission brief
            </h3>
            <label>
              Description
              <textarea
                rows={6}
                value={draft.summary}
                onChange={(e) => edit({ summary: e.target.value })}
              />
            </label>
            <label>
              Objectives · One per line
              <textarea
                rows={7}
                value={draft.objectives}
                onChange={(e) => edit({ objectives: e.target.value })}
              />
            </label>
            <label>
              Quest giver
              <select
                value={draft.giver}
                onChange={(e) => edit({ giver: e.target.value })}
              >
                <option value="">Unassigned</option>
                {draft.giver && !actors.some((a) => a.id === draft.giver) && (
                  <option value={draft.giver}>Missing NPC</option>
                )}
                {actors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Location
              <input
                value={draft.location}
                onChange={(e) => edit({ location: e.target.value })}
              />
            </label>
            <label>
              Reward description
              <input
                value={draft.reward}
                onChange={(e) => edit({ reward: e.target.value })}
              />
            </label>
          </div>
          <div className="wb-properties wb-summary">
            <h3>Journal preview</h3>
            <h2>{draft.name || "Untitled quest"}</h2>
            <strong>
              {[actors.find((a) => a.id === draft.giver)?.name, draft.location]
                .filter(Boolean)
                .join(" · ")}
            </strong>
            <p>{draft.summary}</p>
            <ol>
              {draft.objectives
                .split("\n")
                .filter((o) => o.trim())
                .map((o, i) => (
                  <li key={i}>{o}</li>
                ))}
            </ol>
            {draft.reward && (
              <>
                <h3>Reward</h3>
                <p>{draft.reward}</p>
              </>
            )}
          </div>
        </>
      ) : (
        <Suspense fallback={<p>Opening wardrobe…</p>}>
          <CrewStudio
            arena={arena}
            look={draft.look}
            change={(look) => edit({ look })}
          />
        </Suspense>
      )}
    </dialog>,
    document.body,
  );
}
