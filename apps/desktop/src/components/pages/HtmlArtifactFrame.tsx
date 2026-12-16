import { useEffect, useId, useMemo, useState } from "react";
import type { ScriptRunResult } from "@lifequest/vault-core";
import { api } from "@/lib/ipc";
import { useLiveData } from "@/state/LiveDataProvider";

/**
 * Sandboxed, theme-injected, live-SQL HTML artifact renderer.
 *
 * SECURITY MODEL
 * - Always renders inside `<iframe sandbox="allow-scripts" srcdoc="...">` — NEVER
 *   `allow-same-origin`, so the artifact gets an opaque origin and cannot touch
 *   `window.lifequest`, cookies, localStorage, or the parent DOM.
 * - Strict CSP blocks all outbound network requests (`default-src 'none'`),
 *   allowing only inline styles/scripts and data-URI images/fonts.
 * - Live vault data comes ONLY from the optional read-only SQL `querySource`,
 *   executed by main's read-only SQLite runner (`api().scriptRun`) with fetches
 *   rejected, and injected as serialized JSON (`window.LIFEQUEST_DATA`).
 *
 * THEME INHERITANCE
 * - Snapshots LifeQuest's semantic CSS custom properties from `documentElement`
 *   and re-snapshots whenever `data-theme`, `data-skin`, `class`, or `style`
 *   changes, so Forge/Nous day & night skins flow directly into the artifact.
 */

const THEME_TOKENS = [
  "--background",
  "--card",
  "--muted-surface",
  "--bg-panel",
  "--bg-subtle",
  "--foreground",
  "--muted-foreground",
  "--primary",
  "--primary-foreground",
  "--accent",
  "--accent-fill",
  "--accent-tint",
  "--border",
  "--border-soft",
  "--line",
  "--divider",
  "--destructive",
  "--green",
  "--green-bg",
  "--green-border",
  "--blue",
  "--blue-bg",
  "--blue-border",
  "--amber",
  "--amber-bg",
  "--amber-border",
  "--radius-xs",
  "--radius-control",
  "--radius-sm",
  "--radius-md",
  "--radius-pill",
  "--font-sans",
  "--font-mono",
  "--font-display",
] as const;

function snapshotThemeCss(): { varsCss: string; colorScheme: "dark" | "light" } {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { varsCss: "", colorScheme: "light" };
  }
  const root = document.documentElement;
  const computed = window.getComputedStyle(root);
  const lines: string[] = [];
  for (const name of THEME_TOKENS) {
    const val = computed.getPropertyValue(name).trim();
    if (val) lines.push(`${name}: ${val};`);
  }
  const attrTheme = root.getAttribute("data-theme");
  const isDark =
    attrTheme === "dark" ||
    root.classList.contains("dark") ||
    (attrTheme !== "light" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  return {
    varsCss: lines.join("\n    "),
    colorScheme: isDark ? "dark" : "light",
  };
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function buildArtifactSrcDoc(opts: {
  frameId: string;
  html: string;
  varsCss: string;
  colorScheme: "dark" | "light";
  dataPayload: Record<string, unknown>;
  compact: boolean;
}): string {
  const { frameId, html, varsCss, colorScheme, dataPayload, compact } = opts;
  const csp =
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:;";
  const dataJson = safeInlineJson(dataPayload);
  const idJson = safeInlineJson(frameId);

  return `<!DOCTYPE html>
<html lang="en" data-theme="${colorScheme}">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <style>
    :root {
      color-scheme: ${colorScheme};
      ${varsCss}
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--card, transparent);
      color: var(--foreground, inherit);
      font-family: var(--font-sans, system-ui, sans-serif);
      font-size: ${compact ? "13px" : "14px"};
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    body {
      padding: ${compact ? "0.25rem 0" : "0.2rem 0.1rem"};
      overflow-x: auto;
    }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th, td {
      padding: 0.45rem 0.6rem;
      border-bottom: 1px solid var(--border);
      text-align: left;
    }
    th {
      color: var(--muted-foreground);
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    code, pre { font-family: var(--font-mono, monospace); }
    button {
      font: inherit;
      border-radius: var(--radius-control, 8px);
      border: 1px solid var(--border);
      background: var(--muted-surface);
      color: var(--foreground);
      padding: 0.35rem 0.7rem;
      cursor: pointer;
    }
    button:hover { border-color: var(--primary); }
    input, select, textarea {
      font: inherit;
      color: var(--foreground);
      background: var(--background);
      border: 1px solid var(--border);
      border-radius: var(--radius-xs, 6px);
      padding: 0.35rem 0.55rem;
    }
  </style>
  <script>
    window.LIFEQUEST_DATA = ${dataJson};
  </script>
</head>
<body>
${html}
<script>
  (function () {
    var frameId = ${idJson};
    var last = 0;
    function report() {
      var h = Math.ceil(document.body ? document.body.offsetHeight : 0);
      if (h > 0 && h !== last) {
        last = h;
        try {
          window.parent.postMessage({ type: "lq-artifact-height", frameId: frameId, height: h }, "*");
        } catch (_) {}
      }
    }
    if (typeof ResizeObserver !== "undefined" && document.body) {
      new ResizeObserver(report).observe(document.body);
    }
    window.addEventListener("load", report);
    setTimeout(report, 30);
    setTimeout(report, 180);
  })();
</script>
</body>
</html>`;
}

export type HtmlArtifactFrameProps = {
  domainSlug: string;
  title: string;
  html: string;
  querySource?: string;
  height?: number;
  /** Compact height-capped embed for Dashboard page pins. */
  compact?: boolean;
};

export function HtmlArtifactFrame({
  domainSlug,
  title,
  html,
  querySource,
  height,
  compact = false,
}: HtmlArtifactFrameProps) {
  const frameId = useId();
  const live = useLiveData();
  const [themeSnap, setThemeSnap] = useState(snapshotThemeCss);
  const [queryState, setQueryState] = useState<{
    ready: boolean;
    rev: number;
    queries: ScriptRunResult["queries"];
    warnings: string[];
    error: string | null;
    updatedAt: string;
  }>(() => ({
    ready: !(querySource ?? "").trim(),
    rev: 0,
    queries: [],
    warnings: [],
    error: null,
    updatedAt: new Date().toISOString(),
  }));

  const defaultHeight = compact
    ? Math.min(height ?? 240, 280)
    : Math.max(180, Math.min(height ?? 320, 1400));
  const [measuredHeight, setMeasuredHeight] = useState<number>(defaultHeight);

  // Sync theme tokens when skin or day/night mode changes on <html>.
  useEffect(() => {
    setThemeSnap(snapshotThemeCss());
    if (typeof MutationObserver === "undefined") return;
    const obs = new MutationObserver(() => {
      setThemeSnap(snapshotThemeCss());
    });
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme", "data-skin"],
    });
    return () => obs.disconnect();
  }, []);

  // Re-run optional read-only SQL querySource on mount and whenever vault data changes.
  useEffect(() => {
    const trimmed = (querySource ?? "").trim();
    if (!trimmed) {
      setQueryState((prev) => ({
        ready: true,
        rev: prev.rev + 1,
        queries: [],
        warnings: [],
        error: null,
        updatedAt: new Date().toISOString(),
      }));
      return;
    }

    // Belt-and-suspenders: refuse any JSON querySource that declares fetches on render.
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as { fetches?: unknown[] };
        if (Array.isArray(parsed.fetches) && parsed.fetches.length > 0) {
          setQueryState((prev) => ({
            ready: true,
            rev: prev.rev + 1,
            queries: [],
            warnings: [],
            error: "HTML artifacts only run read-only SQL queries (fetches are disabled).",
            updatedAt: new Date().toISOString(),
          }));
          return;
        }
      } catch {
        // Let the engine return its canonical parse error.
      }
    }

    let cancelled = false;
    void (async () => {
      try {
        const res = await api().scriptRun({ domainSlug, source: trimmed });
        if (cancelled) return;
        if (res.ok) {
          const val = res.value as ScriptRunResult;
          setQueryState((prev) => ({
            ready: true,
            rev: prev.rev + 1,
            queries: val.queries ?? [],
            warnings: val.warnings ?? [],
            error: null,
            updatedAt: new Date().toISOString(),
          }));
        } else {
          setQueryState((prev) => ({
            ready: true,
            rev: prev.rev + 1,
            queries: [],
            warnings: [],
            error: res.error,
            updatedAt: new Date().toISOString(),
          }));
        }
      } catch (err) {
        if (cancelled) return;
        setQueryState((prev) => ({
          ready: true,
          rev: prev.rev + 1,
          queries: [],
          warnings: [],
          error: err instanceof Error ? err.message : "Query failed",
          updatedAt: new Date().toISOString(),
        }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [domainSlug, querySource, live]);

  // Listen for auto-height messages from this iframe only.
  useEffect(() => {
    if (height !== undefined && !compact) {
      setMeasuredHeight(Math.max(120, Math.min(height, 1600)));
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; frameId?: string; height?: number } | null;
      if (!data || data.type !== "lq-artifact-height" || data.frameId !== frameId) return;
      if (typeof data.height !== "number" || !Number.isFinite(data.height)) return;
      const minH = compact ? 80 : 88;
      const maxH = compact ? 300 : Math.max(height ?? 900, 1200);
      setMeasuredHeight(Math.max(minH, Math.min(data.height + 6, maxH)));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameId, height, compact]);

  const srcDoc = useMemo(
    () =>
      buildArtifactSrcDoc({
        frameId,
        html,
        varsCss: themeSnap.varsCss,
        colorScheme: themeSnap.colorScheme,
        dataPayload: {
          domainSlug,
          updatedAt: queryState.updatedAt,
          queries: queryState.queries,
          warnings: queryState.warnings,
          error: queryState.error,
        },
        compact,
      }),
    [frameId, html, themeSnap, domainSlug, queryState, compact],
  );

  return (
    <div className={compact ? "html-artifact html-artifact--compact" : "html-artifact"}>
      {queryState.error ? (
        <p className="html-artifact__error" role="alert">
          SQL query error: {queryState.error}
        </p>
      ) : null}
      {queryState.warnings.length > 0 ? (
        <p className="html-artifact__warning">{queryState.warnings.join(" · ")}</p>
      ) : null}
      {queryState.ready ? (
        <iframe
          key={`${queryState.rev}:${themeSnap.colorScheme}`}
          title={title}
          className="html-artifact__frame"
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          style={{ height: `${measuredHeight}px` }}
          data-testid="html-artifact-frame"
        />
      ) : (
        <p className="page-block__empty">Loading artifact data…</p>
      )}
    </div>
  );
}
