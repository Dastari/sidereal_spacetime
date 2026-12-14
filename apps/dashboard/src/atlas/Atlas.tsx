import {
  Fragment,
  useCallback,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Ship,
  Users,
  Footprints,
  ChevronDown,
  Map as MapIcon,
  ScrollText,
  Palette,
  UserRound,
  Settings2,
  Hexagon,
  PanelsTopLeft,
  Play,
  Maximize,
  Minimize,
  SwatchBook,
  Boxes,
  Box,
  Search,
  ChevronLeft,
  ChevronRight,
  RotateCw,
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
import { hostedLibrary } from "./hosted";
import type { VisualManifest } from "@sidereal/render/asset-library";
import Textures from "./Textures";
import { OutputSlider } from "./OutputSlider";
import "./atlas.css";
const DraftStudio = lazy(() => import("./DraftStudio"));
const AtlasShips = lazy(() => import("./AtlasShips"));
const AtlasAsteroids = lazy(() => import("./AtlasAsteroids"));
const InterfaceGallery = lazy(() => import("./InterfaceGallery"));
const AtlasWorlds = lazy(() => import("./AtlasWorlds"));
import { manifest as kitPins } from "@sidereal/render/orbital-kit";
const kitTriangles = new Map(kitPins.pieces.map((p) => [p.id, p.triangles]));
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
  const pin = source.host?.pin(r, source.baseline);
  if (s === "Animated") return !!pin?.motion;
  if (s === "Rig" || s === "Articulated" || s === "Signals" || s === "Flight")
    return pin?.motion === s;
  if (s === "Orbital") return Boolean(r.kitId);
  if (s === "Fit review")
    return (
      !!r.grid?.measured &&
      !r.grid.fits &&
      !(
        r.kitId &&
        (source.kit?.pieces.has(r.kitId) ||
          (!source.baseline && source.host?.kit(r)))
      )
    );
  if (s === "Sockets") return !!r.grid;
  return !s || available(r, source) === s;
}
const number = (v: number) => v.toLocaleString("en-US");
const perPage = 9;
const noRows: Entry[] = [];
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
    draw: () => main.current?.draw(),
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
type Tools = {
  shipyard?: string;
  universe?: string;
  definitions?: string;
  interface?: string;
};
type MenuAction =
  | { label: string; icon: typeof Box; run: () => void }
  | { label: string; icon: typeof Box; href: string | undefined };
function StudioMenu({
  label,
  icon: Icon,
  actions,
}: {
  label: string;
  icon: typeof Box;
  actions: MenuAction[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    function away(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div
      className="at-menu"
      ref={ref}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
          ref.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon />
        {label}
        <ChevronDown />
      </button>
      {open && (
        <div className="at-flyout">
          {actions.map((action) => {
            const Mark = action.icon;
            return "run" in action ? (
              <button
                key={action.label}
                onClick={() => {
                  setOpen(false);
                  action.run();
                }}
              >
                <Mark />
                {action.label}
              </button>
            ) : (
              action.href && (
                <a
                  key={action.label}
                  href={action.href}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setOpen(false)}
                >
                  <Mark />
                  {action.label}
                  <ArrowUpRight />
                </a>
              )
            );
          })}
        </div>
      )}
    </div>
  );
}
export default function Atlas({
  manifest,
  tools = {},
}: { manifest?: VisualManifest; tools?: Tools } = {}) {
  const host = useMemo(
    () => (manifest ? hostedLibrary(manifest) : undefined),
    [manifest],
  );
  const [initial] = useState(() => new URLSearchParams(location.hash.slice(1)));
  const studio = initial.get("studio");
  const [draft, setDraft] = useState<
    "crew" | "arena" | "npcs" | "quests" | undefined
  >(
    studio === "crew" ||
      studio === "arena" ||
      studio === "npcs" ||
      studio === "quests"
      ? studio
      : undefined,
  );
  const [brightness, setBrightness] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [backdrop, setBackdrop] = useState("grid");
  const grading = useRef<HTMLDetailsElement>(null);
  const shipyard =
    tools.shipyard ?? (!manifest ? "/shipyard/prefabs" : undefined);
  const openMaps = async () => {
    try {
      const maps = source.kit?.maps ?? (await host?.maps());
      if (maps) setTexture(maps);
      else input.current?.click();
    } catch {
      setNotice("Could not open the surface maps.");
    }
  };
  const [ships, setShips] = useState(!!manifest && studio === "ships");
  const [asteroids, setAsteroids] = useState(studio === "asteroids");
  const [gallery, setGallery] = useState(studio === "gallery");
  const closeGallery = useCallback(() => setGallery(false), []);
  const [worlds, setWorlds] = useState(studio === "worlds");
  const [expanded, setExpanded] = useState(false);
  const [texture, setTexture] = useState<Uint8Array>();
  const [stationKit, setStationKit] = useState<Source["kit"]>();
  const [stationStatus, setStationStatus] = useState("");

  const start = entries.findIndex((e) => e.id === initial.get("asset"));
  const initialStyle =
    styles.find((e) => e.id === initial.get("theme")) ?? styles[0];
  const [group, setGroup] = useState(groups[0]),
    [category, setCategory] = useState(""),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("");
  const [family, setFamily] = useState<(typeof comparisons)[number]>();
  const [angle, setAngle] = useState<AtlasView>("quarter");
  const [overlay, setOverlay] = useState(true);
  const [page, setPage] = useState(Math.floor(Math.max(0, start) / perPage)),
    [id, setId] = useState(entries[start]?.id ?? "");
  const [source, setSource] = useState<Source>(() => ({ ...empty(), host })),
    [notice, setNotice] = useState("");
  const [style, setStyle] = useState(initialStyle);
  const [finish, setFinish] = useState<Finish>({
    dye: style.dye,
    mapping: {},
    original: false,
  });
  const input = useRef<HTMLInputElement>(null);
  const [whole, setWhole] = useState(studio !== "station");
  const [exteriorMaps, setExteriorMaps] = useState<Uint8Array>();
  const [station, setStation] = useState(
    studio === "station" || studio === "assembly",
  );
  useEffect(() => {
    if (!station || !host || source.kit || stationKit) return;
    const stop = new AbortController();
    if (whole) {
      if (exteriorMaps) return;
      void host
        .maps()
        .then((m) => {
          if (!stop.signal.aborted) setExteriorMaps(m);
        })
        .catch(() => {
          if (!stop.signal.aborted)
            setStationStatus("Exterior surface maps unavailable");
        });
      return () => stop.abort();
    }
    setStationStatus("Streaming station models…");
    void host
      .assembly(stop.signal, "station")
      .then((kit) => {
        if (!stop.signal.aborted) {
          setStationKit(kit);
          setStationStatus("");
        }
      })
      .catch(() => {
        if (!stop.signal.aborted)
          setStationStatus(
            "Station models failed to load. Close and reopen to retry.",
          );
      });
    return () => stop.abort();
  }, [host, station, source.kit, stationKit, whole, exteriorMaps]);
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
          [
            r.id,
            r.kitId,
            r.name,
            r.category,
            r.group,
            ...r.materials,
            ...(host?.pin(r, source.baseline)?.clips ?? []),
          ]
            .join(" ")
            .toLowerCase()
            .includes(w),
        ),
    );
  }, [category, group, query, source, status, host]);
  const rows = useMemo(
    () =>
      family?.models ?? filtered.slice(page * perPage, (page + 1) * perPage),
    [family, filtered, page],
  );
  const selected = rows.find((r) => r.id === id) ?? rows[0];
  const obscured = !!(
    draft ||
    worlds ||
    station ||
    gallery ||
    texture ||
    asteroids ||
    ships
  );
  const model = useModels(
    obscured ? noRows : rows,
    obscured ? undefined : selected,
    source,
    finish,
    family ? angle : undefined,
  );
  const frame = comparisonWidth(model.thumbs);
  const metre = 100 / frame + "%";
  const chosenFamily = comparisons.find((f) => f.models.includes(selected));
  const pin = selected && host?.pin(selected, source.baseline);
  const local =
    selected?.kitId &&
    (source.kit?.pieces.has(selected.kitId) ||
      (pin && pin === host?.kit(selected)));
  useEffect(() => {
    if ((!manifest && !initial.has("studio")) || !selected) return;
    const panel =
      draft ??
      (ships
        ? "ships"
        : station
          ? whole
            ? "assembly"
            : "station"
          : asteroids
            ? "asteroids"
            : worlds
              ? "worlds"
              : gallery
                ? "gallery"
                : "");
    history.replaceState(
      null,
      "",
      "#" +
        new URLSearchParams({
          asset: selected.id,
          theme: style.id,
          ...(panel ? { studio: panel } : {}),
        }).toString(),
    );
  }, [
    manifest,
    initial,
    draft,
    selected,
    style.id,
    station,
    whole,
    asteroids,
    worlds,
    gallery,
    ships,
  ]);
  const measurement = model.thumbs[selected?.id]?.measure;
  const state = selected && available(selected, source);
  const visible =
    state === "Review" || state === "Loaded" || state === "Published";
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
    <main
      className={"atlas" + (expanded ? " at-expanded" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape") setExpanded(false);
      }}
    >
      {ships && (
        <Suspense fallback={null}>
          <AtlasShips
            source={source}
            finish={finish}
            faction={style.id}
            choose={choose}
            close={() => setShips(false)}
          />
        </Suspense>
      )}
      {asteroids && (
        <Suspense fallback={null}>
          <AtlasAsteroids close={() => setAsteroids(false)} />
        </Suspense>
      )}
      {gallery && (
        <Suspense fallback={null}>
          <InterfaceGallery close={closeGallery} editor={tools.interface} />
        </Suspense>
      )}
      {worlds && (
        <Suspense fallback={<span>Opening worlds…</span>}>
          <AtlasWorlds close={() => setWorlds(false)} />
        </Suspense>
      )}
      {texture && (
        <Textures maps={texture} close={() => setTexture(undefined)} />
      )}
      {draft && (
        <Suspense
          fallback={
            <div className="at-pending" role="status">
              Opening workspace…
            </div>
          }
        >
          <DraftStudio
            mode={draft === "arena" ? "crew" : draft}
            arena={draft === "arena"}
            setArena={(on) => setDraft(on ? "arena" : "crew")}
            close={() => setDraft(undefined)}
          />
        </Suspense>
      )}
      <header className="at-workbar">
        <div className="at-brand">
          <Boxes />
          <h1>
            Sidereal <strong>Atlas</strong>
          </h1>
        </div>
        <div className="at-studios" role="group" aria-label="Studios">
          <button
            className="at-active"
            onClick={() => {
              setGroup(groups[0]);
              setStatus("");
              setCategory("");
              setQuery("");
              change();
            }}
          >
            <Box />
            Models
          </button>
          <StudioMenu
            label="Characters"
            icon={Users}
            actions={[
              {
                label: "Crew wardrobe",
                icon: Shirt,
                run: () => setDraft("crew"),
              },
              {
                label: "Motion arena",
                icon: Footprints,
                run: () => setDraft("arena"),
              },
              {
                label: "NPC editor",
                icon: UserRound,
                run: () => setDraft("npcs"),
              },
            ]}
          />
          <StudioMenu
            label="Construction"
            icon={Layers}
            actions={[
              ...(host
                ? [{ label: "Ships", icon: Ship, run: () => setShips(true) }]
                : []),
              {
                label: "Station studio",
                icon: Layers,
                run: () => setStation(true),
              },
              { label: "Shipyard editor", icon: Component, href: shipyard },
            ]}
          />
          <StudioMenu
            label="Universe"
            icon={Orbit}
            actions={[
              { label: "Worlds", icon: Orbit, run: () => setWorlds(true) },
              {
                label: "Asteroids",
                icon: Hexagon,
                run: () => setAsteroids(true),
              },
              { label: "Universe editor", icon: MapIcon, href: tools.universe },
            ]}
          />
          <StudioMenu
            label="Materials"
            icon={Palette}
            actions={[
              {
                label: host || source.kit ? "Textures" : "Load surface maps",
                icon: SwatchBook,
                run: () => void openMaps(),
              },
              {
                label: "Display grading",
                icon: SlidersHorizontal,
                run: () => {
                  if (grading.current) {
                    grading.current.open = true;
                    grading.current.scrollIntoView({ block: "nearest" });
                  }
                },
              },
              {
                label: "Faction finish",
                icon: Palette,
                run: () => {
                  document
                    .querySelector(".at-finish")
                    ?.scrollIntoView({ block: "nearest" });
                },
              },
            ]}
          />
          <button onClick={() => setDraft("quests")}>
            <ScrollText />
            Quests
          </button>
          <button onClick={() => setGallery(true)}>
            <PanelsTopLeft />
            UI kit
          </button>
          {(tools.definitions || tools.interface) && (
            <StudioMenu
              label="Editors"
              icon={Settings2}
              actions={[
                { label: "Definitions", icon: Boxes, href: tools.definitions },
                {
                  label: "Interface editor",
                  icon: PanelsTopLeft,
                  href: tools.interface,
                },
              ]}
            />
          )}
        </div>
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
          aria-label="Load local files"
          className="at-load"
          title="Choose orbital.kit.gz, r005 component GLBs or a palette (JSON or six-swatch PNG)"
          onClick={() => input.current?.click()}
        >
          <Upload />
          <span>Load local files</span>
        </button>
      </header>
      {station && (
        <Suspense fallback={<span>Opening studio…</span>}>
          <StationStudio
            whole={whole}
            setWhole={setWhole}
            exteriorMaps={exteriorMaps}
            kit={source.kit ?? stationKit}
            finish={finish}
            faction={style.id}
            choose={choose}
            load={() => input.current?.click()}
            close={() => setStation(false)}
            notice={notice || (!source.kit && stationStatus) || ""}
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
                setStatus("");
                setQuery("");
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
        {host && (
          <>
            <h3>Animation</h3>
            {["Animated", "Articulated", "Rig", "Signals", "Flight"].map(
              (s) => (
                <button
                  key={s}
                  aria-pressed={!family && status === s}
                  onClick={() => {
                    setStatus(status === s ? "" : s);
                    setGroup(groups[0]);
                    setCategory("");
                    setQuery("");
                    change();
                  }}
                >
                  <Play />
                  {s === "Animated" ? "All motion" : s === "Rig" ? "Clips" : s}
                  <small>
                    {number(
                      entries.filter((r) => matchesRevision(r, s, source))
                        .length,
                    )}
                  </small>
                </button>
              ),
            )}
          </>
        )}
        <h3>Availability</h3>
        {[
          "",
          "Published",
          ...(host ? ["Review"] : ["Local file"]),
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
          {!host && (
            <>
              <a href={shipyard}>
                Shipyard <ArrowUpRight />
              </a>
              <a href="/planets">
                Planet studio <ArrowUpRight />
              </a>
            </>
          )}
          <a href={wiki("Art/Visual Theme")} target="_blank" rel="noreferrer">
            Art direction <ArrowUpRight />
          </a>
        </div>
      </nav>
      <section className="at-library">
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

        {notice && <p role="alert">{notice}</p>}
        {(source.kit || source.files.size > 0) && (
          <button
            className="at-local"
            onClick={() => {
              setSource({ ...empty(), host });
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
            const motion = host?.pin(r, source.baseline)?.motion;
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
                  {motion && (
                    <b className="at-motion">
                      <Play />
                      {motion}
                    </b>
                  )}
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
                        : item === "Published" ||
                            item === "Loaded" ||
                            item === "Review"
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
        <div className="at-stage" data-backdrop={backdrop}>
          <canvas
            aria-label="Orbit selected model"
            ref={model.view}
            style={{
              filter:
                brightness === 100 && saturation === 100
                  ? "none"
                  : `brightness(${brightness}%) saturate(${saturation}%)`,
              visibility: visible && !model.error ? "visible" : "hidden",
            }}
          />
          {visible && (
            <>
              <button
                className="at-enlarge"
                aria-label={expanded ? "Shrink model" : "Enlarge model"}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Minimize /> : <Maximize />}
              </button>
              <button aria-label="Reset camera" onClick={model.reset}>
                <RotateCw />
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
                    (source.kit?.pieces.get(selected.kitId)?.triangles ??
                      (local
                        ? kitTriangles.get(selected.kitId)
                        : undefined))) ||
                    selected.triangles,
                )}{" "}
                triangles · {model.materials.length} materials
              </small>
            )}
            {pin && !source.kit && !source.files.has(selected.id) && (
              <small title={pin.sha256}>
                {number(Math.ceil(pin.bytes / 1024))} KiB · SHA-256{" "}
                {pin.sha256.slice(0, 12)}
              </small>
            )}
            {host?.kit(selected) &&
              host.original(selected) &&
              !source.kit &&
              !source.files.has(selected.id) && (
                <label className="at-original">
                  <input
                    type="checkbox"
                    checked={!!source.baseline}
                    onChange={(e) => {
                      setSource({ ...source, baseline: e.target.checked });
                      setStatus("");
                      setGroup(groups[0]);
                      setCategory("");
                      setQuery("");
                      setPage(Math.floor(entries.indexOf(selected) / perPage));
                      setId(selected.id);
                    }}
                  />{" "}
                  Compare with earlier model
                </label>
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
              <Fragment key={selected.id}>
                <div className="at-play">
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
                {local &&
                  (selected.kitId?.startsWith("drive.") ||
                    selected.kitId?.startsWith("reactor.")) && (
                    <OutputSlider
                      controls={model.playback}
                      channel={
                        selected.kitId.startsWith("drive.") ? "thrust" : "load"
                      }
                      draw={model.draw}
                    />
                  )}
              </Fragment>
            )}
            {selected.wiki && (
              <a href={wiki(selected.wiki)} target="_blank" rel="noreferrer">
                View catalogue requirement <ArrowUpRight />
              </a>
            )}
          </div>
        )}
        <details className="at-grade" ref={grading}>
          <summary>
            <SlidersHorizontal /> Display grading <ChevronDown />
          </summary>
          <label>
            Backdrop
            <select
              value={backdrop}
              onChange={(e) => setBackdrop(e.target.value)}
            >
              <option value="grid">Studio grid</option>
              <option value="dark">Black</option>
              <option value="neutral">Neutral grey</option>
              <option value="light">White</option>
            </select>
          </label>
          <label>
            Brightness{" "}
            <input
              type="range"
              min={30}
              max={200}
              value={brightness}
              onChange={(e) => setBrightness(e.target.valueAsNumber)}
            />
            <output>{brightness}%</output>
          </label>
          <label>
            Saturation{" "}
            <input
              type="range"
              min={0}
              max={200}
              value={saturation}
              onChange={(e) => setSaturation(e.target.valueAsNumber)}
            />
            <output>{saturation}%</output>
          </label>
          <div className="at-row">
            <small>Inspector preview only</small>
            <button
              onClick={() => {
                setBrightness(100);
                setSaturation(100);
                setBackdrop("grid");
              }}
            >
              <RotateCcw />
              Reset
            </button>
          </div>
        </details>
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
