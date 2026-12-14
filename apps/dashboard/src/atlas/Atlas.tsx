import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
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
  Ruler,
} from "lucide-react";
import {
  createAtlasStage,
  canFire,
  materialAssignments,
  channels,
  channelFor,
  type Finish,
  type AtlasView,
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
import {
  comparisons,
  sections,
  comparisonWidth,
  dimensions,
  sizeOf,
  type Still,
  projectedSocket,
  projectedGrid,
  footprintLabel,
  socketOutline,
} from "./component-families";
import "./atlas.css";
const StationStudio = lazy(() => import("./StationStudio"));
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
  if (s === "Fit review")
    return (
      !!r.grid?.measured &&
      !r.grid.fits &&
      !(r.kitId && source.kit?.pieces.has(r.kitId))
    );
  if (s === "Sockets") return !!r.grid;
  return !s || available(r, source) === s;
}
const number = (v: number) => v.toLocaleString("en-US");
const perPage = 9;
const reverse = (row: Entry) =>
  row.group === "Crew" ||
  (row.category === "Weapon" && row.grid?.mount !== "face") ||
  row.category === "Sensor" ||
  !!row.kitId?.startsWith("munition.") ||
  !!row.kitId?.startsWith("thermal.") ||
  (!!row.kitId?.startsWith("battery.") && !row.kitId.includes("torpedo")) ||
  (row.category === "Interior" && !row.id.startsWith("console.")) ||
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
  compare?: AtlasView,
) {
  const view = useRef<HTMLCanvasElement>(null),
    main = useRef<Stage | null>(null);
  const strip = useRef<{ canvas: HTMLCanvasElement; stage: Stage } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [thumbs, setThumbs] = useState<Record<string, Still>>({});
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
          reverse(selected) ||
            selected.kitId?.startsWith("module.tractor-projector"),
          undefined,
          undefined,
          false,
          asset.maps ? selected.kitId : undefined,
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
      const sheet: Record<string, Still> = {};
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
            compare,
            compare && row.grid ? socketOutline(row.grid) : undefined,
            row.grid?.mount === "floor",
          );
          if (!signal.aborted)
            url = surface.canvas.toDataURL("image/webp", 0.92);
        } catch {
          url = "failed";
        }
        if (signal.aborted) return;
        const still = {
          url,
          measure: url === "failed" ? undefined : surface.stage.measure,
        };
        if (compare) sheet[row.id] = still;
        else setThumbs((old) => ({ ...old, [row.id]: still }));
      }
      if (!signal.aborted) {
        // Reveal the sheet together so rendered pieces never jump in scale.
        if (compare) setThumbs(sheet);
        surface.stage.clear();
      }
    }, 140);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [rows, source, finish, compare]);
  return {
    view,
    reset: () => main.current?.reset(),
    playback:
      !loading && main.current?.animated ? main.current.controls : undefined,
    clips: loading ? [] : (main.current?.clips ?? []),
    play: (index: number) => main.current?.play(index),
    pause: (paused: boolean) => main.current?.pause(paused),
    motion: (state: MachineryState, paused: boolean, effects?: boolean) => {
      if (main.current) {
        Object.assign(main.current.controls, { state, paused });
        if (effects !== undefined) main.current.controls.effects = effects;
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
  const [family, setFamily] = useState<(typeof comparisons)[number]>();
  const [angle, setAngle] = useState<AtlasView>("quarter");
  const [overlay, setOverlay] = useState(true);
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
  const [station, setStation] = useState(false);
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
    () =>
      family?.models ?? filtered.slice(page * perPage, (page + 1) * perPage),
    [family, filtered, page],
  );
  const selected = rows.find((r) => r.id === id) ?? rows[0];
  const model = useModels(
    rows,
    selected,
    source,
    finish,
    family ? angle : undefined,
  );
  const frame = comparisonWidth(model.thumbs);
  const metre = 100 / frame + "%";
  const chosenFamily = comparisons.find((f) => f.models.includes(selected));
  const local = selected?.kitId && source.kit?.pieces.has(selected.kitId);
  const measurement = model.thumbs[selected?.id]?.measure;
  const state = selected && available(selected, source);
  const visible = state === "Loaded" || state === "Published";
  const pages = Math.ceil(filtered.length / perPage);
  const change = () => {
    setPage(0);
    setId("");
    setFamily(undefined);
  };
  const compareFamily = (next: typeof family) => {
    setQuery("");
    setStatus("");
    setCategory("");
    setFamily(next);
    setId(next?.models.includes(selected) ? selected.id : "");
    setPage(0);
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
        if (!family) change();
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
        <button onClick={() => setStation(true)}>
          <Layers />
          Station studio
        </button>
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
      {station && (
        <Suspense fallback={<span>Opening studio…</span>}>
          <StationStudio
            kit={source.kit}
            finish={finish}
            faction={style.id}
            choose={choose}
            load={() => input.current?.click()}
            close={() => setStation(false)}
            notice={notice}
          />
        </Suspense>
      )}
      <nav aria-label="Asset library">
        <h3>Collections</h3>
        <button
          aria-pressed={!!family}
          onClick={() =>
            compareFamily(family ? undefined : (chosenFamily ?? comparisons[0]))
          }
        >
          <Ruler /> Compare sizes
        </button>
        {groups.map((g) => {
          const Icon = symbols[g] ?? Box;
          return (
            <button
              key={g}
              aria-pressed={!family && g === group}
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
            aria-pressed={!family && s === status}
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
              if (!family) change();
            }}
          >
            Unload {number((source.kit?.pieces.size ?? 0) + source.files.size)}{" "}
            local models <RotateCcw />
          </button>
        )}
        {family ? (
          <div className="at-compare">
            <div className="at-toolbar">
              <h2>Compare sizes</h2>
              <select
                aria-label="Component family"
                value={family.id}
                onChange={(e) =>
                  compareFamily(
                    comparisons.find((f) => f.id === e.target.value),
                  )
                }
              >
                {sections.map((section) => (
                  <optgroup key={section.category} label={section.category}>
                    {section.families.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.models.length})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="at-row">
              <label className="at-original">
                <input
                  type="checkbox"
                  checked={overlay}
                  onChange={(e) => setOverlay(e.target.checked)}
                />
                {selected?.grid?.mount === "floor"
                  ? "Floor outlines"
                  : "Socket outlines"}
              </label>
              <select
                aria-label="Comparison view"
                value={angle}
                onChange={(e) => setAngle(e.target.value as AtlasView)}
              >
                <option value="quarter">Three-quarter</option>
                <option value="side">Side</option>
                <option value="aft">Aft</option>
                <option value="top">Top</option>
              </select>
            </div>
            <small>
              1 SCU = 1 × 1 m · ¼ SCU = 0.5 × 0.5 m · Model width × depth ×
              height includes overhangs.
            </small>
            {!source.kit && (
              <button className="at-kit" onClick={() => input.current?.click()}>
                <Upload /> Load orbital.kit.gz to compare private builds
              </button>
            )}
          </div>
        ) : (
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
        )}
        <div
          className={"at-grid" + (family ? " at-sizes" : "")}
          style={
            family
              ? ({ "--at-metre": metre } as React.CSSProperties)
              : undefined
          }
        >
          {rows.map((r) => {
            const item = available(r, source),
              still = model.thumbs[r.id],
              measure = still?.measure,
              url = still?.url;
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
                    <>
                      <img
                        src={url}
                        alt=""
                        style={
                          family && measure
                            ? {
                                width: (measure.frameWidth / frame) * 100 + "%",
                              }
                            : undefined
                        }
                      />
                      {family && measure && overlay && (
                        <svg
                          className="at-socket"
                          viewBox="0 0 100 100"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <polygon
                            points={projectedSocket(measure, frame)}
                            vectorEffect="non-scaling-stroke"
                          />
                          {r.grid && (
                            <path
                              d={projectedGrid(measure, frame, r.grid)}
                              vectorEffect="non-scaling-stroke"
                            />
                          )}
                        </svg>
                      )}
                      {family && measure && (
                        <span className="at-metre" aria-hidden="true">
                          1 m
                        </span>
                      )}
                    </>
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
                  <strong>
                    {family && r.grid?.mount !== "floor" && <b>{sizeOf(r)}</b>}
                    {family
                      ? display(r).replace(/ (SM|MD|LG|XL)$/, "")
                      : display(r)}
                  </strong>
                  {family && r.grid && (
                    <small className="at-area">{footprintLabel(r.grid)}</small>
                  )}
                  <small>
                    {family
                      ? measure
                        ? "Model " + dimensions(measure)
                        : item
                      : r.category}
                  </small>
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
        {!family && pages > 0 && (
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
                  ? selected.kitId
                    ? "Load orbital.kit.gz"
                    : state === "Planned"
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
              {local ? "Orbital kit" : state} · {selected.category}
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
                {footprintLabel(selected.grid)}
                {selected.grid.height !== undefined && (
                  <>
                    {" "}
                    · {selected.grid.mount} · {selected.grid.height} m envelope
                  </>
                )}
              </small>
            )}
            {!family && chosenFamily && (
              <button
                className="at-kit"
                aria-label={"Compare sizes for " + chosenFamily.name}
                onClick={() => compareFamily(chosenFamily)}
              >
                <Ruler /> Compare sizes
              </button>
            )}
            {local && selected.id.startsWith("reactor.") ? (
              <small>Single deck · Verified below 2.3125 m</small>
            ) : local ? (
              measurement && <small>Model {dimensions(measurement)}</small>
            ) : (
              selected.grid && (
                <>
                  {selected.grid.measured && (
                    <small>Model {selected.grid.measured.join(" × ")} m</small>
                  )}
                  {selected.grid.fits === false && (
                    <p role="status">{selected.grid.reason ?? "Check fit"}</p>
                  )}
                </>
              )
            )}
            {model.clips.length > 0 && (
              <ClipPlayer key={selected.id} model={model} />
            )}
            {model.playback && (
              <div className="at-play" key={selected.id}>
                <span>Preview</span>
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
                  {canFire(selected.kitId) && (
                    <option value="firing">Firing</option>
                  )}
                  <option value="overload">Overcharged</option>
                  <option value="damaged">Damaged</option>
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
                <label className="at-original">
                  <input
                    type="checkbox"
                    defaultChecked={model.playback.effects !== false}
                    onChange={(e) =>
                      model.motion(
                        model.playback!.state,
                        model.playback!.paused,
                        e.target.checked,
                      )
                    }
                  />
                  FX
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
              {model.materials.flatMap(materialAssignments).map((m) => (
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
