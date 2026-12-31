import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { InstalledExtension } from "@lifequest/vault-core/pure";
import { api, hasBridgeMethod } from "@/lib/ipc";
import { useLiveDataTopics } from "@/state/LiveDataProvider";

/**
 * Sandboxed host for vault-installed dashboard card extensions.
 *
 * Security invariants (LAWS/EXTENSIONS.md & Fort Knox CSP):
 *  - Renders inside `<iframe sandbox="" srcDoc="...">` — ZERO script execution,
 *    opaque origin, no `allow-same-origin`, no network access (`default-src 'none'`),
 *    and 100% compatible with LifeQuest's Fort Knox `script-src 'self'` CSP.
 *  - Card templates (`card.html`) use declarative HTML, inline CSS with
 *    LifeQuest's semantic tokens, inline SVG, and safe HTML-escaped Mustache-style
 *    bindings (`{{path}}`, `{{#if path}}...{{else}}...{{/if}}`,
 *    `{{#each path}}...{{/each}}`) evaluated purely against the declared
 *    read-only vault projection (`extensions:cardData`).
 *  - Inherits LifeQuest's semantic CSS tokens so Forge/Nous/custom day & night
 *    themes flow cleanly into the card without raw hex duplication.
 *  - When acting as an official built-in card override, renders `fallback`
 *    immediately if disabled, missing, or unable to load.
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

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolvePath(
  scopes: readonly Record<string, unknown>[],
  expr: string,
): unknown {
  const parts = expr.trim().split(".");
  for (let i = scopes.length - 1; i >= 0; i -= 1) {
    let cur: unknown = scopes[i];
    let matched = true;
    for (const part of parts) {
      if (
        cur !== null &&
        typeof cur === "object" &&
        Object.prototype.hasOwnProperty.call(cur, part)
      ) {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        matched = false;
        break;
      }
    }
    if (matched) return cur;
  }
  return undefined;
}

function isTruthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}

/**
 * Pure, zero-eval, HTML-escaping template renderer for sandboxed cards.
 * Supports `{{#each key}}...{{/each}}`, `{{#if key}}...{{else}}...{{/if}}`,
 * and `{{key.path}}`. Strips any `<script>` tags as defense in depth.
 */
function renderCardTemplate(
  template: string,
  scopes: readonly Record<string, unknown>[],
): string {
  let out = template.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

  // Process {{#each path}}...{{/each}}
  out = out.replace(
    /\{\{#each\s+([A-Za-z0-9_.]+)\s*\}\}([\s\S]*?)\{\{\/each\}\}/g,
    (_m, expr: string, body: string) => {
      const val = resolvePath(scopes, expr);
      if (!Array.isArray(val) || val.length === 0) return "";
      return val
        .map((item) => {
          const itemScope: Record<string, unknown> =
            item !== null && typeof item === "object" && !Array.isArray(item)
              ? (item as Record<string, unknown>)
              : { value: item };
          return renderCardTemplate(body, [...scopes, itemScope]);
        })
        .join("");
    },
  );

  // Process {{#if path}}...{{else}}...{{/if}}
  out = out.replace(
    /\{\{#if\s+([A-Za-z0-9_.]+)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g,
    (_m, expr: string, body: string) => {
      const val = resolvePath(scopes, expr);
      const [whenTrue, whenFalse = ""] = body.split("{{else}}");
      return renderCardTemplate(isTruthy(val) ? (whenTrue ?? "") : whenFalse, scopes);
    },
  );

  // Interpolate {{path}} with strict HTML escaping.
  out = out.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_m, expr: string) =>
    escapeHtml(resolvePath(scopes, expr)),
  );

  return out;
}

function buildExtensionCardSrcDoc(opts: {
  html: string;
  varsCss: string;
  colorScheme: "dark" | "light";
  dataPayload: Record<string, unknown>;
}): string {
  const { html, varsCss, colorScheme, dataPayload } = opts;
  const csp =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;";
  const renderedBody = renderCardTemplate(html, [dataPayload]);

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
      font-size: 13px;
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }
    body {
      padding: 2px 0;
      overflow-x: hidden;
    }
  </style>
</head>
<body>
${renderedBody}
</body>
</html>`;
}

export type ExtensionCardHostProps = {
  extensionId: string;
  domainSlug: string | null;
  /** Optional fallback when overriding a compiled built-in Home card. */
  fallback?: ReactNode;
};

export function ExtensionCardHost({
  extensionId,
  domainSlug,
  fallback,
}: ExtensionCardHostProps) {
  const live = useLiveDataTopics(["extensions", "goals", "map", "log", "db", "pins"]);
  const [themeSnap, setThemeSnap] = useState(snapshotThemeCss);
  const [state, setState] = useState<{
    status: "loading" | "ready" | "error";
    rev: number;
    extension: InstalledExtension | null;
    html: string;
    data: Record<string, unknown>;
    error: string | null;
  }>({
    status: "loading",
    rev: 0,
    extension: null,
    html: "",
    data: {},
    error: null,
  });

  useEffect(() => {
    setThemeSnap(snapshotThemeCss());
    if (typeof MutationObserver === "undefined") return;
    const obs = new MutationObserver(() => setThemeSnap(snapshotThemeCss()));
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme", "data-skin"],
    });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!hasBridgeMethod("extensionsCardData")) {
      setState((prev) => ({
        ...prev,
        status: "error",
        error: "Extensions bridge unavailable",
      }));
      return;
    }
    let cancelled = false;
    void api()
      .extensionsCardData(extensionId, domainSlug)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok || !res.value.extension.enabled) {
          setState((prev) => ({
            ...prev,
            status: "error",
            error: res.ok ? "Card extension disabled" : res.error,
          }));
          return;
        }
        setState((prev) => ({
          status: "ready",
          rev: prev.rev + 1,
          extension: res.value.extension,
          html: res.value.html,
          data: res.value.data,
          error: null,
        }));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState((prev) => ({
          ...prev,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [extensionId, domainSlug, live]);

  const srcDoc = useMemo(() => {
    if (state.status !== "ready") return "";
    return buildExtensionCardSrcDoc({
      html: state.html,
      varsCss: themeSnap.varsCss,
      colorScheme: themeSnap.colorScheme,
      dataPayload: state.data,
    });
  }, [state.status, state.html, state.data, themeSnap]);

  if (state.status === "error") {
    if (fallback !== undefined) return <>{fallback}</>;
    return (
      <section
        className="home-card"
        data-testid={`extension-card-error-${extensionId}`}
      >
        <h2 className="home-card__title">{extensionId}</h2>
        <p className="home-card__empty">{state.error ?? "Could not load card."}</p>
      </section>
    );
  }

  if (state.status === "loading" || !state.extension) {
    if (fallback !== undefined) return <>{fallback}</>;
    return (
      <section className="home-card" data-testid={`extension-card-loading-${extensionId}`}>
        <h2 className="home-card__title">{extensionId}</h2>
        <p className="home-card__empty">Loading card…</p>
      </section>
    );
  }

  const frameHeight = state.extension.manifest.defaultHeight ?? 210;

  return (
    <section
      className="home-card home-card--extension"
      data-testid={`extension-card-${extensionId}`}
      data-extension-version={state.extension.manifest.version}
    >
      <div className="home-card__header-row">
        <h2 className="home-card__title">{state.extension.manifest.name}</h2>
        <span className="home-card__version muted">
          v{state.extension.manifest.version}
        </span>
      </div>
      <iframe
        key={`${state.rev}:${themeSnap.colorScheme}`}
        title={state.extension.manifest.name}
        className="home-card__extension-frame"
        sandbox=""
        srcDoc={srcDoc}
        style={{ height: `${frameHeight}px` }}
        data-testid={`extension-card-frame-${extensionId}`}
      />
    </section>
  );
}
