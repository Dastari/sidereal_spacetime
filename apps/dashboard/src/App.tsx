import { StudioAuthGate } from "./authoring/StudioAuthGate";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import { THEMES } from "@sidereal/content";
import { ItemSlot, Panel, Readout, Status, ToolButton } from "@sidereal/ui";
import {
  ArrowUpRight,
  BookOpen,
  Box,
  Layers,
  LayoutGrid,
  NotebookText,
  MousePointer2,
  Move,
  Orbit,
  Palette,
  Redo2,
  RotateCw,
  Shield,
  Ship,
  Undo2,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { ThemePicker } from "./editor/ThemePicker";
import { WorkspaceBoundary } from "./editor/WorkspaceBoundary";
import "./editor/theme.css";
import "./style.css";
const Atlas = lazy(() => import("./atlas/Atlas"));
const PrefabShipyard = lazy(() => import("./shipyard/prefab/PrefabShipyard"));
const OldNotes = lazy(async () => ({
  default: (await import("./atlas/OldNotes")).OldNotes,
}));
const tools = [
  [
    "Shipyard",
    Ship,
    "Build a hull, fit rooms and equipment, and publish a design.",
    "prefabs",
  ],
  [
    "Asset atlas",
    Layers,
    "Compare models, try finishes and inspect crew, textures and worlds.",
    "atlas",
  ],
  [
    "Component workshop",
    Palette,
    "Browse the dashboard’s web parts and material families.",
    "components",
  ],
  [
    "Old notes",
    NotebookText,
    "Save a copy of the drafts stored in this browser.",
    "notes",
  ],
] as const;
type Route = "dashboard" | (typeof tools)[number][3];
const ROUTE_PATHS: Record<Route, string> = {
  dashboard: "/",
  prefabs: "/shipyard/prefabs",
  atlas: "/atlas",
  components: "/components",
  notes: "/old-notes",
};
function currentRoute(): Route {
  const path = location.pathname;
  if (path === "/shipyard" || path.startsWith("/shipyard/")) return "prefabs";
  return (
    tools.find(([, , , route]) => ROUTE_PATHS[route] === path)?.[3] ??
    "dashboard"
  );
}
export default function App() {
  return (
    <StudioAuthGate>
      <StudioApp />
    </StudioAuthGate>
  );
}
function StudioApp() {
  const [route, setRoute] = useState<Route>(currentRoute);
  useEffect(() => {
    const pop = () => setRoute(currentRoute());
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const navigate = (next: Route) => {
    history.pushState({}, "", ROUTE_PATHS[next]);
    setRoute(next);
  };
  const clientUrl = new URL(window.location.href);
  clientUrl.port = import.meta.env.VITE_CLIENT_PORT;
  clientUrl.pathname = "/";
  clientUrl.search = "";
  clientUrl.hash = "";
  return (
    <div className="app">
      <div className="workspace">
        <nav className="rail studio-rail" aria-label="Creator workspaces">
          <a
            className="studio-mark"
            href="/"
            aria-label="Sidereal Creator home"
            title="Sidereal Creator"
            onClick={(e) => {
              e.preventDefault();
              navigate("dashboard");
            }}
          >
            <Orbit size={26} />
          </a>
          <ToolButton
            label="Workspaces"
            active={route === "dashboard"}
            onClick={() => navigate("dashboard")}
          >
            <LayoutGrid />
          </ToolButton>
          {tools.map(([title, Icon, , destination]) => (
            <ToolButton
              key={destination}
              label={title}
              active={route === destination}
              onClick={() => navigate(destination)}
            >
              <Icon />
            </ToolButton>
          ))}
          <span className="rail-spacer" />
          <a
            className="tool-button"
            aria-label="Open game"
            title="Open game"
            href={import.meta.env.VITE_CLIENT_URL ?? clientUrl.href}
          >
            <ArrowUpRight />
          </a>
          <ThemePicker />
          <a
            className="tool-button"
            href="/help/shipyard.md"
            target="_blank"
            aria-label="Read Shipyard help"
          >
            <BookOpen />
          </a>
        </nav>
        <WorkspaceBoundary key={route}>
          <Suspense
            fallback={
              <div className="workspace-loading" role="status">
                Loading workspace…
              </div>
            }
          >
            {route === "atlas" ? (
              <Atlas />
            ) : route === "prefabs" ? (
              <PrefabShipyard />
            ) : route === "notes" ? (
              <OldNotes />
            ) : route === "dashboard" ? (
              <main className="dashboard">
                <div className="page-heading">
                  <div>
                    <span className="muted">Sidereal Studio</span>
                    <h1>Creator workspaces</h1>
                    <p>
                      Open developer mode in the game with F8 to edit systems,
                      stations, definitions, people and stories.
                    </p>
                  </div>
                  <a
                    href="/help/shipyard.md"
                    target="_blank"
                    className="secondary"
                  >
                    Open Shipyard help <ArrowUpRight size={17} />
                  </a>
                </div>
                <div className="suite-list">
                  {tools.map(([title, Icon, description, destination]) => (
                    <button
                      key={destination}
                      className="suite-row"
                      onClick={() => navigate(destination)}
                    >
                      <span className="suite-icon">
                        <Icon size={24} />
                      </span>
                      <div>
                        <h2>{title}</h2>
                        <p>{description}</p>
                      </div>
                      <ArrowUpRight size={18} />
                    </button>
                  ))}
                </div>
              </main>
            ) : (
              <main className="dashboard">
                <div className="page-heading">
                  <div>
                    <span className="muted">Design workshop</span>
                    <h1>Instruments with a purpose.</h1>
                    <p>
                      New components for the flight deck, interiors and creator
                      tools.
                    </p>
                  </div>
                </div>
                <div className="component-grid">
                  <Panel title="Status & telemetry">
                    <Status good>Connected</Status>
                    <Status>Awaiting input</Status>
                    <Readout label="Reservoir capacity" value="120" unit="kg" />
                  </Panel>
                  <Panel title="Equipment slots">
                    <div className="slot-grid">
                      {[
                        "Helmet",
                        "Suit",
                        "Primary",
                        "Utility",
                        "Backpack",
                        "Boots",
                      ].map((s, i) => (
                        <ItemSlot key={s} label={s}>
                          {i === 0 ? (
                            <Shield size={23} />
                          ) : i === 2 ? (
                            <Box size={23} />
                          ) : undefined}
                        </ItemSlot>
                      ))}
                    </div>
                    <p className="fine-print">
                      UI specimens; no inventory mutation is connected yet.
                    </p>
                  </Panel>
                  <Panel title="Toolbar">
                    <div className="tool-samples">
                      <ToolButton label="Select" active>
                        <MousePointer2 />
                      </ToolButton>
                      <ToolButton label="Move">
                        <Move />
                      </ToolButton>
                      <ToolButton label="Rotate">
                        <RotateCw />
                      </ToolButton>
                      <ToolButton label="Undo">
                        <Undo2 />
                      </ToolButton>
                      <ToolButton label="Redo">
                        <Redo2 />
                      </ToolButton>
                    </div>
                  </Panel>
                  <Panel title="Faction material families">
                    {THEMES.map((t) => (
                      <p key={t}>{t}</p>
                    ))}
                  </Panel>
                </div>
              </main>
            )}
          </Suspense>
        </WorkspaceBoundary>
      </div>
    </div>
  );
}
