import { useEffect, useMemo, useRef, useState } from "react";
import {
  Boxes,
  Box,
  Search,
  ChevronLeft,
  ChevronRight,
  Scan,
  Upload,
  BookOpen,
  RotateCcw,
  ArrowUpRight,
  Layers,
  Shirt,
  Armchair,
  Orbit,
  Component,
  BriefcaseBusiness,
  PackageOpen,
  SlidersHorizontal,
  Download,
} from "lucide-react";
import {
  createAtlasStage,
  channels,
  channelFor,
  type Finish,
  type MachineryState,
  type Channel,
} from "@sidereal/render/atlas";
import {
  entries,
  styles,
  available,
  geometry,
  loadFiles,
  type Entry,
  type Source,
} from "./library";
import { readPalette, colourStrip, saveColourStrip } from "./finishes";
import "./atlas.css";
const wiki = (page: string) =>
  "https://wiki.sidereal.dastari.net/" +
  page.split("/").map(encodeURIComponent).join("/");
const groups = ["All assets", ...new Set(entries.map((e) => e.group))];
const symbols: Record<string, typeof Box> = {
  "All assets": Boxes,
  "Ship systems": Component,
  Crew: Shirt,
  Structure: Layers,
  Interiors: Armchair,
  Equipment: BriefcaseBusiness,
  Environment: Orbit,
};
function matchesRevision(r: Entry, s: string, source: Source) {
  if (s === "Orbital") return Boolean(r.kitId);
  if (s === "Fit review") return !!r.grid?.measured && !r.grid.fits;
  if (s === "Sockets") return !!r.grid;
  return !s || available(r, source) === s;
}
const number = (v: number) => v.toLocaleString("en-US");
const perPage = 9;
const reverse = (row: Entry) =>
  row.group === "Crew" ||
  row.category === "Quarters" ||
  row.id.startsWith("reactor.") ||
  !!row.kitId?.startsWith("prop.");
const empty = () => ({ files: new Map() });
const display = (r: Entry) =>
  r.name.replace(/^Prop props \w+ /i, "").replace(/^./, (s) => s.toUpperCase());
type Stage = ReturnType<typeof createAtlasStage>;
function useModels(
  rows: Entry[],
  selected: Entry | undefined,
  source: Source,
  finish: Finish,
) {
  const view = useRef<HTMLCanvasElement>(null),
    main = useRef<Stage | null>(null);
  const strip = useRef<{ canvas: HTMLCanvasElement; stage: Stage } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [materials, setMaterials] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 360;
    canvas.height = 224;
    try {
      main.current = createAtlasStage(view.current!, true);
      strip.current = { canvas, stage: createAtlasStage(canvas, false) };
    } catch {
      setFailed(true);
    }
    return () => {
      main.current?.dispose();
      strip.current?.stage.dispose();
    };
  }, []);
  useEffect(() => {
    const stop = new AbortController(),
      { signal } = stop;
    const screen = main.current;
    setMaterials([]);
    setError("");
    screen?.clear();
    if (!selected || !screen) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      try {
        const asset = await geometry(selected, source, signal);
        if (!asset || signal.aborted) return;
        const names = await screen.load(
          asset.bytes,
          finish,
          asset.maps,
          reverse(selected),
        );
        if (!signal.aborted) setMaterials([...new Set(names)]);
      } catch {
        if (!signal.aborted) setError("Unable to render this revision.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => stop.abort();
  }, [selected, source, finish]);
  useEffect(() => {
    const stop = new AbortController(),
      { signal } = stop;
    const surface = strip.current;
    setThumbs({});
    if (!surface) return;
    const timer = setTimeout(async () => {
      for (const row of rows) {
        if (signal.aborted) break;
        let url = "";
        try {
          const asset = await geometry(row, source, signal);
          if (!asset || signal.aborted) continue;
          await surface.stage.load(
            asset.bytes,
            finish,
            asset.maps,
            reverse(row),
          );
          if (!signal.aborted)
            url = surface.canvas.toDataURL("image/webp", 0.92);
        } catch {
          url = "failed";
        }
        if (!signal.aborted) setThumbs((old) => ({ ...old, [row.id]: url }));
      }
      if (!signal.aborted) surface.stage.clear();
    }, 140);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [rows, source, finish]);
  return {
    view,
    reset: () => main.current?.reset(),
    playback: main.current?.controls,
    clips: loading ? [] : (main.current?.clips ?? []),
    play: (index: number) => main.current?.play(index),
    pause: (paused: boolean) => main.current?.pause(paused),
    motion: (state: MachineryState, paused: boolean) => {
      if (main.current) {
        Object.assign(main.current.controls, { state, paused });
        main.current.draw();
      }
    },
    error: failed ? "WebGL is unavailable." : error,
    thumbs,
    materials,
    loading,
    failed,
  };
}
function ClipPlayer({ model }: { model: ReturnType<typeof useModels> }) {
  const [index, setIndex] = useState(-1);
  const [paused, setPaused] = useState(false);
  return (
    <div className="at-play">
      <select
        aria-label="Animation clip"
        value={index}
        onChange={(e) => {
          const next = Number(e.target.value);
          model.play(next);
          setIndex(next);
          setPaused(false);
        }}
      >
        <option value="-1">Rest pose</option>
        {model.clips.map((name, i) => (
          <option key={i} value={i}>
            {name || "Clip " + (i + 1)}
          </option>
        ))}
      </select>
      <label className="at-original">
        <input
          type="checkbox"
          disabled={index < 0}
          checked={paused}
          onChange={(e) => {
            setPaused(e.target.checked);
            model.pause(e.target.checked);
          }}
        />
        Pause
      </label>
    </div>
  );
}
export default function Atlas() {
  const [group, setGroup] = useState(groups[0]),
    [category, setCategory] = useState(""),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("");
  const [page, setPage] = useState(0),
    [id, setId] = useState("");
  const [source, setSource] = useState<Source>(empty),
    [notice, setNotice] = useState("");
  const [style, setStyle] = useState(styles[0]);
  const [finish, setFinish] = useState<Finish>({
    dye: style.dye,
    mapping: {},
    original: false,
  });
  const input = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState(false);
  const categories = useMemo(
    () =>
      [
        ...new Set(
          entries
            .filter((r) => group === groups[0] || r.group === group)
            .map((r) => r.category),
        ),
      ].sort(),
    [group],
  );
  const filtered = useMemo(() => {
    const words = query
      .trim()
      .toLowerCase()
      .replace(/armour/g, "armor")
      .replace(/\bguns?\b/g, "firearms")
      .split(/\s+/);
    return entries.filter(
      (r) =>
        (group === groups[0] || group === r.group) &&
        (!category || category === r.category) &&
        matchesRevision(r, status, source) &&
        words.every((w) =>
          [r.id, r.name, r.category, r.group, ...r.materials]
            .join(" ")
            .toLowerCase()
            .includes(w),
        ),
    );
  }, [category, group, query, source, status]);
  const rows = useMemo(
    () => filtered.slice(page * perPage, (page + 1) * perPage),
    [filtered, page],
  );
  const selected = rows.find((r) => r.id === id) ?? rows[0];
  const model = useModels(rows, selected, source, finish);
  const state = selected && available(selected, source);
  const visible = state === "Loaded" || state === "Published";
  const pages = Math.ceil(filtered.length / perPage);
  const change = () => {
    setPage(0);
    setId("");
  };
  const choose = (s: typeof style) => {
    setStyle(s);
    setFinish({ ...finish, dye: s.dye, original: false });
  };
  const importFiles = async (files: File[]) => {
    try {
      if (files.length === 1 && files[0].name.endsWith(".json")) {
        const data = readPalette(await files[0].text());
        setStyle(styles.find((s) => s.id === data.id)!);
        setFinish({
          dye: data.dye,
          mapping: data.mapping ?? {},
          original: false,
        });
      } else if (
        files.length === 1 &&
        files[0].name.toLowerCase().endsWith(".png")
      ) {
        setFinish({
          ...finish,
          dye: await colourStrip(files[0]),
          original: false,
        });
      } else {
        setSource(await loadFiles(files, source));
        change();
      }
      setNotice("");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Invalid files");
    }
  };
  const count = (g: string) =>
    g === groups[0]
      ? entries.length
      : entries.filter((r) => r.group === g).length;
  return (
    <main className="atlas">
      <header>
        <Boxes size={26} />
        <h1>Asset atlas</h1>
        <label className="at-search">
          <Search size={18} />
          <input
            type="search"
            placeholder="Search assets, IDs or materials"
            aria-label="Search assets"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              change();
            }}
          />
        </label>
        <input
          hidden
          multiple
          accept=".gz,.glb,.json,.png"
          ref={input}
          type="file"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void importFiles(files);
          }}
        />
        <button
          className="at-load"
          title="Choose orbital.kit.gz, r005 component GLBs or a palette (JSON or six-swatch PNG)"
          onClick={() => input.current?.click()}
        >
          <Upload />
          Load local files
        </button>
      </header>
      <nav aria-label="Asset library">
        <h3>Collections</h3>
        {groups.map((g) => {
          const Icon = symbols[g] ?? Box;
          return (
            <button
              key={g}
              aria-pressed={g === group}
              onClick={() => {
                setGroup(g);
                setCategory("");
                change();
              }}
            >
              <Icon />
              {g}
              <small>{number(count(g))}</small>
            </button>
          );
        })}
        <h3>Availability</h3>
        {[
          "",
          "Published",
          "Local file",
          "Loaded",
          "Planned",
          "Orbital",
          "Sockets",
          "Fit review",
        ].map((s) => (
          <button
            key={s}
            aria-pressed={s === status}
            onClick={() => {
              setStatus(s);
              change();
            }}
          >
            <i data-kind={s} />
            {s === "Orbital" ? "Orbital kit" : s || "All revisions"}
            <small>
              {number(
                s
                  ? entries.filter((r) => matchesRevision(r, s, source)).length
                  : entries.length,
              )}
            </small>
          </button>
        ))}
        <div className="at-links">
          <a href="/shipyard/prefabs">
            Shipyard <ArrowUpRight />
          </a>
          <a href="/planets">
            Planet studio <ArrowUpRight />
          </a>
          <a href={wiki("Art/Visual Theme")} target="_blank" rel="noreferrer">
            Art direction <ArrowUpRight />
          </a>
        </div>
      </nav>
      <section className="at-library">
        {notice && <p role="alert">{notice}</p>}
        {(source.kit || source.files.size > 0) && (
          <button
            className="at-local"
            onClick={() => {
              setSource(empty());
              change();
            }}
          >
            Unload {number((source.kit?.pieces.size ?? 0) + source.files.size)}{" "}
            local models <RotateCcw />
          </button>
        )}
        <div className="at-toolbar">
          <h2>
            {group} <small>{number(filtered.length)}</small>
          </h2>
          <select
            aria-label="Category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              change();
            }}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="at-grid">
          {rows.map((r) => {
            const item = available(r, source),
              url = model.thumbs[r.id];
            return (
              <button
                key={r.id}
                title={r.id}
                aria-pressed={r === selected}
                onClick={() => setId(r.id)}
              >
                <div className="at-photo">
                  <i data-kind={item} title={item} />
                  {url && url !== "failed" ? (
                    <img src={url} alt="" />
                  ) : (
                    <span>
                      <PackageOpen />
                      {model.failed || url === "failed"
                        ? "Unavailable"
                        : item === "Published" || item === "Loaded"
                          ? "Rendering…"
                          : item}
                    </span>
                  )}
                </div>
                <div className="at-label">
                  <strong>{display(r)}</strong>
                  <small>{r.category}</small>
                </div>
              </button>
            );
          })}
          {!rows.length && (
            <button
              className="at-empty"
              onClick={() => {
                setQuery("");
                setCategory("");
                setGroup(groups[0]);
                setStatus("");
                change();
              }}
            >
              No matches · Clear filters
            </button>
          )}
        </div>
        {pages > 0 && (
          <footer>
            <span>
              {number(page * perPage + 1)}–
              {number(page * perPage + rows.length)} of{" "}
              {number(filtered.length)}
            </span>
            <button
              aria-label="Previous page"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft />
            </button>
            {page + 1} / {pages}
            <button
              aria-label="Next page"
              disabled={page + 1 >= pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight />
            </button>
          </footer>
        )}
      </section>
      <aside>
        <div className="at-stage">
          <canvas
            aria-label="Orbit selected model"
            ref={model.view}
            style={{
              visibility: visible && !model.error ? "visible" : "hidden",
            }}
          />
          {visible && (
            <>
              <button aria-label="Reset camera" onClick={model.reset}>
                <Scan />
              </button>
              <small>Drag to orbit · Scroll to zoom</small>
            </>
          )}
          {(!visible || model.error || model.loading) && (
            <span>
              {!selected
                ? "Select a model"
                : !visible
                  ? state === "Planned"
                    ? "Design entry · No linked model"
                    : (selected.file ?? "Load orbital.kit.gz")
                  : model.error || "Rendering…"}
            </span>
          )}
        </div>
        {selected && (
          <div className="at-item">
            <div>
              <i data-kind={state} />
              {state} · {selected.category}
            </div>
            <h2>{display(selected)}</h2>
            <code>{selected.id}</code>
            {visible && (
              <small>
                {number(
                  (selected.kitId &&
                    source.kit?.pieces.get(selected.kitId)?.triangles) ||
                    selected.triangles,
                )}{" "}
                triangles · {model.materials.length} materials
              </small>
            )}
            {selected.grid && (
              <small>
                {selected.grid.width} × {selected.grid.depth} m ·{" "}
                {selected.grid.mount} · {selected.grid.height} m envelope
              </small>
            )}
            {state === "Loaded" && selected.id.startsWith("reactor.") ? (
              <small>Single deck · Verified below 2.3125 m</small>
            ) : (
              selected.grid && (
                <>
                  {selected.grid.measured && (
                    <small>Model {selected.grid.measured.join(" × ")} m</small>
                  )}
                  {!selected.grid.fits && (
                    <p role="status">{selected.grid.reason ?? "Check fit"}</p>
                  )}
                </>
              )
            )}
            {model.clips.length > 0 && (
              <ClipPlayer key={selected.id} model={model} />
            )}
            {model.playback &&
              model.materials.some((m) => /^(core|trace)\./.test(m)) && (
                <div className="at-play">
                  <select
                    aria-label="Machinery state"
                    defaultValue={model.playback.state}
                    onChange={(e) =>
                      model.motion(
                        e.target.value as MachineryState,
                        !!model.playback?.paused,
                      )
                    }
                  >
                    <option value="off">Off</option>
                    <option value="running">Running</option>
                    <option value="overload">Overload</option>
                  </select>
                  <label className="at-original">
                    <input
                      type="checkbox"
                      defaultChecked={model.playback.paused}
                      onChange={(e) =>
                        model.motion(model.playback!.state, e.target.checked)
                      }
                    />
                    Pause
                  </label>
                </div>
              )}
            {selected.wiki && (
              <a href={wiki(selected.wiki)} target="_blank" rel="noreferrer">
                View catalogue requirement <ArrowUpRight />
              </a>
            )}
          </div>
        )}
        <section className="at-finish">
          <div className="at-row">
            <h3>Faction finish</h3>
            <button onClick={() => setDocs(!docs)} aria-expanded={docs}>
              <BookOpen />
              Design brief
            </button>
          </div>
          <div className="at-row">
            <select
              aria-label="Faction finish"
              value={style.id}
              onChange={(e) =>
                choose(styles.find((b) => b.id === e.target.value)!)
              }
            >
              {styles.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              aria-label="Reset colours"
              title="Restore preset colours"
              onClick={() => choose(style)}
            >
              <RotateCcw />
            </button>
            <a
              download={style.id + ".json"}
              aria-label="Export palette"
              title="Export palette"
              href={
                "data:application/json," +
                encodeURIComponent(
                  JSON.stringify(
                    { id: style.id, dye: finish.dye, mapping: finish.mapping },
                    null,
                    2,
                  ),
                )
              }
            >
              <Download />
            </a>
          </div>
          {docs && (
            <article>
              <strong>
                {style.colours ? "Proposed palette" : "Ship preset"} ·{" "}
                {style.name}
              </strong>
              {[style.hull, style.interior, style.kit, style.check].map((t) => (
                <p key={t}>{t}</p>
              ))}
              <a
                href={wiki("Art/Visual Theme") + "#" + style.id}
                target="_blank"
                rel="noreferrer"
              >
                Open wiki brief <ArrowUpRight />
              </a>
            </article>
          )}
          <div className="at-channels">
            {channels.map((k) => (
              <label key={k}>
                <input
                  type="color"
                  value={finish.dye[k]}
                  aria-label={k}
                  onChange={(e) =>
                    setFinish({
                      ...finish,
                      original: false,
                      dye: { ...finish.dye, [k]: e.target.value },
                    })
                  }
                />
                {k}
              </label>
            ))}
          </div>
          <div className="at-row">
            <label className="at-original">
              <input
                type="checkbox"
                checked={finish.original}
                onChange={(e) =>
                  setFinish({ ...finish, original: e.target.checked })
                }
              />
              Show original materials
            </label>
            <button
              title="Save a colour texture to edit and reload"
              onClick={() => saveColourStrip(finish.dye, style.id)}
            >
              Save PNG
            </button>
          </div>
          {!!model.materials.length && (
            <details>
              <summary>
                <SlidersHorizontal /> Material assignments
              </summary>
              {model.materials.map((m) => (
                <label key={m}>
                  <span>{m}</span>
                  <select
                    aria-label={"Assign " + m}
                    value={finish.mapping[m] ?? ""}
                    onChange={(e) => {
                      const mapping = { ...finish.mapping };
                      if (e.target.value)
                        mapping[m] = e.target.value as Channel | "original";
                      else delete mapping[m];
                      setFinish({ ...finish, mapping, original: false });
                    }}
                  >
                    <option value="">
                      Auto · {channelFor(m) ?? "original"}
                    </option>
                    <option value="original">Original</option>
                    {channels.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              ))}
            </details>
          )}
        </section>
      </aside>
    </main>
  );
}
