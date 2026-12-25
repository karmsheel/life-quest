/**
 * E2E harness for the Digital Mentors kit: mounts the real DataPage,
 * DatabasePage, and PageCanvasPage over the real Electron preload bridge
 * (`window.lifequest`) backed by a real vault on disk.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import DataPage from "@/pages/DataPage";
import DatabasePage from "@/pages/DatabasePage";
import PageCanvasPage from "@/pages/PageCanvasPage";
import { VaultProvider } from "@/state/VaultProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import "@/styles/global.css";

type HarnessWindow = {
  mentorsRigGo?: (to: string) => void;
  mentorsRigPath?: string;
};

function RigRouterBridge() {
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    const w = window as unknown as HarnessWindow;
    w.mentorsRigGo = (to: string) => navigate(to);
    w.mentorsRigPath = location.pathname;
  }, [navigate, location.pathname]);
  return null;
}

function App() {
  return (
    <MemoryRouter initialEntries={["/data"]}>
      <VaultProvider>
        <LiveDataProvider>
          <ChatDockProvider>
            <RigRouterBridge />
            <main className="shell__content">
              <Routes>
                <Route path="/data" element={<DataPage />} />
                <Route path="/data/:slug/:dbId" element={<DatabasePage />} />
                <Route path="/pages/:slug/:pageId" element={<PageCanvasPage />} />
              </Routes>
            </main>
          </ChatDockProvider>
        </LiveDataProvider>
      </VaultProvider>
    </MemoryRouter>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
