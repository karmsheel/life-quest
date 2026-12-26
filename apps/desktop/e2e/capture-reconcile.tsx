/**
 * E2E harness page rendering the shipped `DatabasePage` on
 * `/data/financial/finance:manual-captures` against the real vault's Manual
 * captures metadata and rows (handed in by `capture-reconcile.electron.mjs`).
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type {
  DatabaseListEntry,
  DatabaseMeta,
  DatabaseRow,
  ReconcileManualCapturesResult,
} from "@lifequest/vault-core";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import DatabasePage from "@/pages/DatabasePage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { applyAppSkin } from "./apply-app-skin";
import {
  installMockBridge,
  mockDomainRecord,
  mockVaultSnapshot,
  ok,
} from "./mock-bridge";
import "@/styles/global.css";

applyAppSkin("dark");

type HarnessPayload = {
  meta: DatabaseMeta;
  rows: DatabaseRow[];
  databases: DatabaseListEntry[];
  reconcileResult: ReconcileManualCapturesResult;
  rowsAfterReconcile: DatabaseRow[];
};

declare global {
  interface Window {
    __CAPTURE_RECONCILE_MOUNT__?: (payload: HarnessPayload) => void;
    __CAPTURE_RECONCILE_READY__?: boolean;
  }
}

let rootHandle: ReturnType<typeof createRoot> | null = null;

window.__CAPTURE_RECONCILE_MOUNT__ = (payload: HarnessPayload) => {
  let currentRows = payload.rows;

  const snap = mockVaultSnapshot({
    lifequest: {
      schemaVersion: 1,
      id: "capture-reconcile-vault",
      name: "Capture Reconcile Vault",
      createdAt: "2026-10-01T00:00:00.000Z",
    },
    domains: [mockDomainRecord("financial", { name: "Finance" })],
  });

  installMockBridge({
    vaultGetSnapshot: () => ok(snap),
    domainGetActive: () => "financial",
    dbGet: () => ok(payload.meta),
    dbList: () => ok(payload.databases),
    dbListRows: () => ok(currentRows),
    ingestListBatches: () => ok([]),
    dbListConflicts: () => ok([]),
    kitReconcileCaptures: () => {
      currentRows = payload.rowsAfterReconcile;
      return ok(payload.reconcileResult);
    },
  });

  const el = document.getElementById("root")!;
  if (!rootHandle) rootHandle = createRoot(el);
  rootHandle.render(
    <StrictMode>
      <MemoryRouter initialEntries={["/data/financial/finance:manual-captures"]}>
        <ThemeProvider>
          <VaultProvider>
            <LiveDataProvider>
              <ChatDockProvider>
                <NavDockProvider>
                  <div className="app-frame app-frame--custom-chrome">
                    <WindowTitleBar />
                    <div className="app-frame__body">
                      <Routes>
                        <Route element={<AppShell />}>
                          <Route path="/data/:slug/:dbId" element={<DatabasePage />} />
                        </Route>
                      </Routes>
                    </div>
                  </div>
                </NavDockProvider>
              </ChatDockProvider>
            </LiveDataProvider>
          </VaultProvider>
        </ThemeProvider>
      </MemoryRouter>
    </StrictMode>,
  );
  window.__CAPTURE_RECONCILE_READY__ = true;
};
