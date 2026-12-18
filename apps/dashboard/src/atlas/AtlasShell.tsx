import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Boxes,
  Users,
  Blocks,
  Orbit,
  BookOpen,
  PanelsTopLeft,
  ArrowUpRight,
  Hexagon,
} from "lucide-react";
import { sections, labels, studioHash, type Studio } from "./atlas-routes";
import "./atlas-shell.css";
export type Tools = {
  shipyard?: string;
  universe?: string;
  definitions?: string;
  interface?: string;
};
export const Navigation = createContext<{
  page: Studio;
  go: (next: Studio) => void;
  dirty: RefObject<boolean>;
  hosted: boolean;
  tools: Tools;
} | null>(null);
export function useDraftGuard(dirty: boolean) {
  const guard = useContext(Navigation)?.dirty;
  useLayoutEffect(() => {
    if (!guard) return;
    guard.current = dirty;
    return () => {
      guard.current = false;
    };
  }, [dirty, guard]);
}
const icons = {
  Library: Boxes,
  Crew: Users,
  Construction: Blocks,
  Universe: Orbit,
  Stories: BookOpen,
  Interface: PanelsTopLeft,
};
export function AtlasBar({ children }: { children?: ReactNode }) {
  const { page, go, hosted, tools } = useContext(Navigation)!;
  const current = sections.find((s) => s.pages.some((p) => p === page))!;
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const el of bar.current!.querySelectorAll<HTMLElement>(
      "[aria-current]",
    )) {
      const row = el.parentElement!;
      if (el.offsetLeft + el.offsetWidth > row.clientWidth)
        row.scrollLeft = el.offsetLeft - 10;
    }
  }, [page]);
  function link(to: Studio, title: ReactNode, active?: "location" | "page") {
    return (
      <a
        key={to}
        aria-current={active}
        href={studioHash(to, location.hash)}
        onClick={(e) => {
          if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            go(to);
          }
        }}
      >
        {title}
      </a>
    );
  }
  const links = [
    ["Shipyard", tools.shipyard],
    ["Universe editor", tools.universe],
    ["Definitions", tools.definitions],
    ["Interface editor", tools.interface],
  ].filter(([, url]) => url);
  return (
    <div className="at-shell" ref={bar}>
      <div className="as-primary">
        <div className="as-brand">
          {link(
            "models",
            <>
              <Hexagon />
              Sidereal <strong>Atlas</strong>
            </>,
          )}
        </div>
        <div
          className="as-sections"
          role="navigation"
          aria-label="Atlas sections"
        >
          {sections.map((section) => {
            const Icon = icons[section.name];
            const first = section.pages.find((p) => hosted || p !== "ships")!;
            return link(
              section === current ? page : first,
              <>
                <Icon />
                {section.name}
              </>,
              section === current ? "location" : undefined,
            );
          })}
        </div>
        {links.length > 0 && (
          <details
            className="as-tools"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget))
                e.currentTarget.open = false;
            }}
          >
            <summary>
              Editors <ArrowUpRight />
            </summary>
            <div>
              {links.map(([name, url]) => (
                <a key={name} href={url} target="_blank" rel="noreferrer">
                  {name}
                  <ArrowUpRight />
                </a>
              ))}
            </div>
          </details>
        )}
      </div>
      <div className="as-secondary">
        <div className="as-pages" role="navigation" aria-label={current.name}>
          {current.pages.map(
            (p) =>
              (hosted || p !== "ships") &&
              link(p, labels[p], page === p ? "page" : undefined),
          )}
        </div>
        <div className="as-actions">{children}</div>
      </div>
    </div>
  );
}
