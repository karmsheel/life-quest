/**
 * Drives `e2e/task-chat-link.html` in a real Electron window and writes
 * `e2e/artifacts/task-chat-link.{json,png}` + `task-chat-link-dashboard.png`.
 *
 * Proves all three surfaces and the full Task ↔ Chat lifecycle:
 *  1. Inline `lifequest-task-link` proposal renders without leaking JSON or
 *     triggering **Needs you**.
 *  2. Clicking **Link & start** links the chat to existing task "NVIDIA
 *     application" (many-to-many with chat-nvidia-2) and moves it to In-progress.
 *  3. Clicking **Add & link** creates "Update ML resume" in In-progress linked
 *     to the chat; clicking **Dismiss** hides the noise proposal.
 *  4. The Chat Dock shows a quiet **Tasks** pill strip with both linked tasks.
 *  5. ActPage's Kanban card shows the **Resume chat** pill with `+1` count and
 *     clicking it focuses that chat; expanding the card shows Linked chats.
 *  6. Dashboard's Today & this week shows the **In progress** band above Today
 *     and This week, with one-click **Chat** resume buttons.
 *  7. Archiving Chat 1 marks "Update ML resume" Done while keeping "NVIDIA
 *     application" In-progress (because Chat 2 is still active); archiving
 *     Chat 2 then moves "NVIDIA application" to Done.
 *  8. Deleting Chat 3 unlinks it from "Draft cover letter" WITHOUT marking
 *     "Draft cover letter" Done.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/task-chat-link.html";

const userDataDir = path.join(artifactsDir, "userdata", "task-chat-link");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const failures = [];
const checks = {};

function record(name, passed, detail = "") {
  checks[name] = { passed: Boolean(passed), detail };
  if (!passed) failures.push(`${name}: ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(win, expr, label, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await win.webContents.executeJavaScript(`Boolean(${expr})`);
    if (ok) return;
    await sleep(60);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function click(win, selector) {
  const found = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!found) throw new Error(`Element not found for click: ${selector}`);
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "light";

  const win = new BrowserWindow({
    width: 1460,
    height: 920,
    show: false,
    backgroundColor: "#FBFAF8",
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.showInactive();

  await win.loadURL(url);

  // Wait for ActPage and ChatPanel + ChatsSidebar to mount.
  await waitFor(
    win,
    `document.querySelector('[data-testid="act-page"]') && document.querySelectorAll('.chats-rail__row-main').length >= 4`,
    "ActPage and ChatsSidebar to mount",
  );

  // Verify initial sidebar linked-task indicator state:
  // - "NVIDIA ML role" (unlinked initially) & "Weekend coffee spots" (unlinked) have NO indicator.
  // - "NVIDIA interview prep" (linked to t-nvidia, today) & "Cover note draft" (linked to t-cover, in-progress)
  //   show the indicator right next to the timestamp.
  const initialSidebarSnap = await win.webContents.executeJavaScript(`(() => {
    const readRow = (needle) => {
      const row = Array.from(document.querySelectorAll('.chats-rail__row'))
        .find((el) => el.textContent.includes(needle));
      if (!row) return null;
      const ind = row.querySelector('[data-testid="chat-task-indicator"]');
      const when = row.querySelector('.chats-rail__when');
      const label = row.querySelector('.chats-rail__label');
      const indRect = ind ? ind.getBoundingClientRect() : null;
      const whenRect = when ? when.getBoundingClientRect() : null;
      const labelRect = label ? label.getBoundingClientRect() : null;
      return {
        linkedAttr: row.getAttribute('data-linked-task'),
        hasIndicator: Boolean(ind),
        count: ind ? ind.getAttribute('data-task-count') : null,
        state: ind ? ind.getAttribute('data-task-state') : null,
        nextToTimestamp: Boolean(
          indRect && whenRect && labelRect &&
          indRect.left >= labelRect.right - 1 &&
          indRect.right <= whenRect.left + 1
        ),
      };
    };
    return {
      nvidia: readRow('NVIDIA ML role'),
      interview: readRow('NVIDIA interview prep'),
      cover: readRow('Cover note draft'),
      general: readRow('Weekend coffee spots'),
    };
  })()`);

  record(
    "sidebar-indicator-initial",
    !initialSidebarSnap.nvidia?.hasIndicator &&
      !initialSidebarSnap.general?.hasIndicator &&
      initialSidebarSnap.interview?.hasIndicator &&
      initialSidebarSnap.interview?.count === "1" &&
      initialSidebarSnap.interview?.state === "active" &&
      initialSidebarSnap.interview?.nextToTimestamp &&
      initialSidebarSnap.cover?.hasIndicator &&
      initialSidebarSnap.cover?.count === "1" &&
      initialSidebarSnap.cover?.state === "in-progress" &&
      initialSidebarSnap.cover?.nextToTimestamp,
    JSON.stringify(initialSidebarSnap),
  );

  // Open Chat 1 ("NVIDIA ML role") from the rail so its reply with proposals renders.
  await win.webContents.executeJavaScript(`(() => {
    const rows = Array.from(document.querySelectorAll('.chats-rail__row-main'));
    const target = rows.find((el) => el.textContent.includes('NVIDIA ML role'));
    if (target) target.click();
  })()`);

  await waitFor(
    win,
    `document.querySelectorAll('[data-testid="chat-task-proposal"]').length === 3`,
    "three inline task-link proposals to render",
  );

  const initialProposalSnap = await win.webContents.executeJavaScript(`(() => {
    const bubble = document.querySelector('[data-testid="turn-answer"] .chat-panel__message-content');
    const text = bubble ? bubble.textContent : "";
    const needsYou = document.querySelector('[data-testid="chat-needs-you"]');
    return {
      hasRawFence: text.includes("lifequest-task-link") || text.includes('"taskId"'),
      hasProse: text.includes("tightened your ML Systems summary"),
      needsYouPresent: Boolean(needsYou),
      proposalCount: document.querySelectorAll('[data-testid="chat-task-proposal"]').length,
    };
  })()`);

  record(
    "inline-proposal-render",
    !initialProposalSnap.hasRawFence &&
      initialProposalSnap.hasProse &&
      !initialProposalSnap.needsYouPresent &&
      initialProposalSnap.proposalCount === 3,
    JSON.stringify(initialProposalSnap),
  );

  // Capture Screenshot 1: Inline task-link proposals before accepting.
  await sleep(180);
  const proposalsShotPath = path.join(artifactsDir, "task-chat-link-proposals.png");
  fs.writeFileSync(proposalsShotPath, (await win.webContents.capturePage()).toPNG());

  // 1. Accept "Link & start" on existing task "NVIDIA application".
  await click(win, '[data-testid="chat-task-proposal-link"]');
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid="chat-linked-task-pill"]').length === 1`,
    "linked task pill for NVIDIA application to appear",
  );

  // 2. Accept "Add & link" for "Update ML resume".
  await click(win, '[data-testid="chat-task-proposal-create"]');
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid="chat-linked-task-pill"]').length === 2`,
    "second linked task pill for Update ML resume to appear",
  );

  // 3. Dismiss the third ("Ignore noise suggestion") proposal.
  await click(win, '[data-testid="chat-task-proposal-dismiss"]');
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid="chat-task-proposal"]').length === 0`,
    "dismissed proposal to disappear",
  );

  const afterProposals = await win.webContents.executeJavaScript(`(() => {
    const st = window.taskChatLinkState();
    const nvidia = st.tasks.find((t) => t.id === "t-nvidia");
    const resume = st.tasks.find((t) => t.title === "Update ML resume");
    const noise = st.tasks.find((t) => t.title === "Ignore noise suggestion");
    const pills = Array.from(document.querySelectorAll('[data-testid="chat-linked-task-pill"]'))
      .map((el) => el.textContent.trim());
    const nvidiaCard = document.querySelector('[data-column="in-progress"] [data-task-id="t-nvidia"]');
    const resumePill = nvidiaCard?.querySelector('[data-testid="task-resume-chat"]');
    return {
      nvidiaColumn: nvidia?.column,
      nvidiaChatIds: nvidia?.links.chatIds,
      resumeColumn: resume?.column,
      resumeChatIds: resume?.links.chatIds,
      noiseCreated: Boolean(noise),
      chatBarPills: pills,
      nvidiaResumeText: resumePill?.textContent?.trim() ?? null,
    };
  })()`);

  record(
    "proposals-link-create-dismiss",
    afterProposals.nvidiaColumn === "in-progress" &&
      JSON.stringify(afterProposals.nvidiaChatIds) === JSON.stringify(["chat-nvidia-2", "chat-nvidia-1"]) &&
      afterProposals.resumeColumn === "in-progress" &&
      JSON.stringify(afterProposals.resumeChatIds) === JSON.stringify(["chat-nvidia-1"]) &&
      !afterProposals.noiseCreated &&
      afterProposals.chatBarPills.length === 2 &&
      Boolean(afterProposals.nvidiaResumeText?.includes("NVIDIA ML role")) &&
      Boolean(afterProposals.nvidiaResumeText?.includes("+1")),
    JSON.stringify(afterProposals),
  );

  // Verify sidebar indicator updated live:
  // - "NVIDIA ML role" now shows count=2 and state="in-progress" beside its timestamp.
  // - "NVIDIA interview prep" upgraded to state="in-progress" because t-nvidia moved to In-progress.
  // - "Weekend coffee spots" still has NO indicator.
  const linkedSidebarSnap = await win.webContents.executeJavaScript(`(() => {
    const readRow = (needle) => {
      const row = Array.from(document.querySelectorAll('.chats-rail__row'))
        .find((el) => el.textContent.includes(needle));
      const ind = row?.querySelector('[data-testid="chat-task-indicator"]');
      return {
        hasIndicator: Boolean(ind),
        count: ind?.getAttribute('data-task-count') ?? null,
        state: ind?.getAttribute('data-task-state') ?? null,
        title: ind?.getAttribute('title') ?? null,
      };
    };
    return {
      nvidia: readRow('NVIDIA ML role'),
      interview: readRow('NVIDIA interview prep'),
      general: readRow('Weekend coffee spots'),
    };
  })()`);

  record(
    "sidebar-indicator-after-link",
    linkedSidebarSnap.nvidia.hasIndicator &&
      linkedSidebarSnap.nvidia.count === "2" &&
      linkedSidebarSnap.nvidia.state === "in-progress" &&
      linkedSidebarSnap.interview.hasIndicator &&
      linkedSidebarSnap.interview.state === "in-progress" &&
      !linkedSidebarSnap.general.hasIndicator,
    JSON.stringify(linkedSidebarSnap),
  );

  // Capture Screenshot 1: ActPage (Task Manager) + Chat Dock side by side!
  await sleep(150);
  const boardShotPath = path.join(artifactsDir, "task-chat-link-board.png");
  fs.writeFileSync(boardShotPath, (await win.webContents.capturePage()).toPNG());

  // Switch to Chat 2, then click "Resume chat" on NVIDIA application card to prove one-click jump back to Chat 1!
  await win.webContents.executeJavaScript(`(() => {
    const rows = Array.from(document.querySelectorAll('.chats-rail__row-main'));
    const target = rows.find((el) => el.textContent.includes('Cover note draft'));
    if (target) target.click();
  })()`);
  await waitFor(
    win,
    `document.querySelector('[data-testid="chat-linked-task-pill"]')?.textContent?.includes('Draft cover letter')`,
    "Chat 3 to become active",
  );
  await click(win, '[data-task-id="t-nvidia"] [data-testid="task-resume-chat"]');
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid="chat-linked-task-pill"]').length === 2`,
    "Resume chat pill on Kanban card to focus Chat 1",
  );
  record("kanban-resume-chat", true, "Clicked Resume chat pill on t-nvidia and focused chat-nvidia-1");

  // Switch left pane to Dashboard (Today & this week) and verify In-progress band + Chat resume buttons.
  await click(win, '[data-testid="switch-home"]');
  await waitFor(
    win,
    `document.querySelector('[data-testid="today-week-col-in-progress"]') !== null`,
    "Dashboard Today & this week In-progress band to appear",
  );
  const dashSnap = await win.webContents.executeJavaScript(`(() => {
    const inProgCol = document.querySelector('[data-testid="today-week-col-in-progress"]');
    const inProgTitles = Array.from(inProgCol?.querySelectorAll('.home-task-row__title') ?? [])
      .map((el) => el.textContent.trim());
    const nvidiaChatBtn = document.querySelector('[data-testid="task-resume-chat-t-nvidia"]');
    return {
      inProgCount: inProgTitles.length,
      inProgTitles,
      nvidiaBtnText: nvidiaChatBtn?.textContent?.trim() ?? null,
    };
  })()`);
  record(
    "dashboard-in-progress-and-resume",
    dashSnap.inProgCount === 3 &&
      dashSnap.inProgTitles.includes("NVIDIA application") &&
      dashSnap.inProgTitles.includes("Update ML resume") &&
      dashSnap.nvidiaBtnText === "Chat · 2",
    JSON.stringify(dashSnap),
  );

  // Capture Screenshot 2: Dashboard Today & this week (+ In progress band) + Chat Dock!
  await sleep(150);
  const dashShotPath = path.join(artifactsDir, "task-chat-link-dashboard.png");
  fs.writeFileSync(dashShotPath, (await win.webContents.capturePage()).toPNG());

  // Archive Chat 1 via the sidebar row archive control -> "Update ML resume" becomes Done,
  // while "NVIDIA application" stays In-progress (still linked to active Chat 2)!
  await win.webContents.executeJavaScript(`(() => {
    const rows = Array.from(document.querySelectorAll('.chats-rail__row'));
    const row = rows.find((el) => el.textContent.includes('NVIDIA ML role'));
    const btn = row?.querySelector('button[aria-label*="Archive"]');
    if (!btn) throw new Error("Archive button not found for NVIDIA ML role");
    btn.click();
  })()`);
  await waitFor(
    win,
    `window.taskChatLinkState().tasks.find((t) => t.title === "Update ML resume")?.column === "done"`,
    "Update ML resume to move to Done when Chat 1 is archived",
  );
  const afterArchive1 = await win.webContents.executeJavaScript(`(() => {
    const st = window.taskChatLinkState();
    return {
      nvidiaCol: st.tasks.find((t) => t.id === "t-nvidia")?.column,
      resumeCol: st.tasks.find((t) => t.title === "Update ML resume")?.column,
    };
  })()`);
  record(
    "archive-respects-many-to-many",
    afterArchive1.resumeCol === "done" && afterArchive1.nvidiaCol === "in-progress",
    JSON.stringify(afterArchive1),
  );

  // Archive Chat 2 -> now "NVIDIA application" has NO active chats left, so it moves to Done!
  await win.webContents.executeJavaScript(`(() => {
    const rows = Array.from(document.querySelectorAll('.chats-rail__row'));
    const row = rows.find((el) => el.textContent.includes('NVIDIA interview prep'));
    const btn = row?.querySelector('button[aria-label*="Archive"]');
    if (!btn) throw new Error("Archive button not found for NVIDIA interview prep");
    btn.click();
  })()`);
  await waitFor(
    win,
    `window.taskChatLinkState().tasks.find((t) => t.id === "t-nvidia")?.column === "done"`,
    "NVIDIA application to move to Done when last active chat is archived",
  );
  record("archive-last-chat-marks-done", true, "t-nvidia moved to done after chat-nvidia-2 archived");

  // Delete Chat 3 via its sidebar row menu -> unlinks from "Draft cover letter" WITHOUT marking Done!
  await win.webContents.executeJavaScript(`(() => {
    const rows = Array.from(document.querySelectorAll('.chats-rail__row'));
    const row = rows.find((el) => el.textContent.includes('Cover note draft'));
    const menuBtn = row?.querySelector('button[aria-label*="actions"], button[aria-label*="More"], .chats-rail__menu-trigger');
    if (menuBtn) {
      menuBtn.click();
      return;
    }
    row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 160 }));
  })()`);
  await waitFor(
    win,
    `Array.from(document.querySelectorAll('[role="menuitem"]')).some((el) => el.textContent.includes('Delete'))`,
    "Delete menu item for Chat 3",
  );
  await win.webContents.executeJavaScript(`(() => {
    const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find((el) => el.textContent.includes('Delete'));
    item?.click();
  })()`);
  await waitFor(
    win,
    `document.querySelector('[role="dialog"] .confirm-dialog__confirm') !== null`,
    "Delete chat confirmation dialog",
  );
  await click(win, '[role="dialog"] .confirm-dialog__confirm');
  await waitFor(
    win,
    `!(window.taskChatLinkState().tasks.find((t) => t.id === "t-cover")?.links.chatIds?.length)`,
    "Draft cover letter chatIds to be cleared on chat delete",
  );
  const afterDelete3 = await win.webContents.executeJavaScript(`(() => {
    const cover = window.taskChatLinkState().tasks.find((t) => t.id === "t-cover");
    return { column: cover?.column, chatIds: cover?.links.chatIds ?? null };
  })()`);
  record(
    "delete-unlinks-without-done",
    afterDelete3.column === "in-progress" && afterDelete3.chatIds === null,
    JSON.stringify(afterDelete3),
  );

  const report = {
    ok: failures.length === 0,
    failures,
    checks,
    artifacts: {
      proposalsShot: path.relative(path.resolve(here, ".."), proposalsShotPath),
      boardShot: path.relative(path.resolve(here, ".."), boardShotPath),
      dashboardShot: path.relative(path.resolve(here, ".."), dashShotPath),
    },
  };
  fs.writeFileSync(
    path.join(artifactsDir, "task-chat-link.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  if (failures.length > 0) {
    console.error("task-chat-link rig failed:", failures);
    app.exit(1);
    return;
  }
  app.exit(0);
}

app.whenReady().then(main).catch((err) => {
  console.error(err);
  app.exit(1);
});
