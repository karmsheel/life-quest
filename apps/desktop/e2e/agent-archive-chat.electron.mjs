/**
 * The agent-initiated chat archive rig: can the companion archive a chat via
 * `archive_chat` through the REAL Electron app, real Pi harness, real MCP door,
 * real vault, and real renderer?
 *
 * What this proves end-to-end:
 *   1. The local companion MCP door advertises `archive_chat` with its real
 *      schema (`chatId` required) to the built-in Pi companion.
 *   2. The turn's system instructions include `Current chat id: <id>` and
 *      instruct the companion to call `archive_chat` when explicitly asked.
 *   3. Asking the companion to archive the active chat executes `archive_chat`,
 *      persists `archived: true` in the session store, removes the row from the
 *      working Chats sidebar, closes its tab in the real renderer UI, and moves
 *      a linked Task Manager task to `done`.
 *   4. Asking the companion to archive a pinned chat refuses with `PINNED` and
 *      leaves the pinned chat unarchived in the sidebar.
 *
 * Artifacts:
 *   e2e/artifacts/agent-archive-chat.json
 *   e2e/artifacts/agent-archive-chat.png
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const REPORT_PATH = path.join(artifactsDir, "agent-archive-chat.json");
const SHOT_PATH = path.join(artifactsDir, "agent-archive-chat.png");
const MODEL = "rig-archive-model";
const DEV_URL = process.env.VITE_DEV_SERVER_URL || "http://127.0.0.1:5173";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function writeChunk(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function chatChunk(delta, finishReason = null, usage = null) {
  return {
    id: "chatcmpl_rig_archive",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: MODEL,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  };
}

function messagesText(messages) {
  return (Array.isArray(messages) ? messages : [])
    .map((m) => {
      if (typeof m?.content === "string") return m.content;
      if (Array.isArray(m?.content)) {
        return m.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join(" ");
      }
      return "";
    })
    .join("\n");
}

function lastToolResult(body) {
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    if (msgs[i]?.role === "tool") {
      const raw = typeof msgs[i].content === "string" ? msgs[i].content : "";
      try {
        return JSON.parse(raw);
      } catch {
        return { raw };
      }
    }
  }
  return null;
}

function systemText(body) {
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  return msgs
    .filter((m) => m?.role === "system" || m?.role === "developer")
    .map((m) => (typeof m?.content === "string" ? m.content : ""))
    .join("\n");
}

function startFakeEndpoint() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = req.url ?? "";
    if (req.method === "GET" && url.endsWith("/models")) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model" }] }));
      return;
    }
    if (req.method === "POST" && url.endsWith("/chat/completions")) {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        let parsed = {};
        try {
          parsed = JSON.parse(body);
        } catch {
          // ignore
        }
        const tools = (Array.isArray(parsed.tools) ? parsed.tools : []).map(
          (t) => t?.function?.name ?? t?.name ?? "",
        );
        const sys = systemText(parsed);
        const toolResult = lastToolResult(parsed);
        const match = /Current chat id:\s*([^\s.]+)/.exec(sys);
        const promptChatId = match ? match[1] : null;
        const text = messagesText(parsed.messages);

        requests.push({
          at: Date.now(),
          hasArchiveTool: tools.includes("archive_chat"),
          promptChatId,
          hasToolResult: toolResult !== null,
          toolResult,
        });

        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });

        if (toolResult !== null) {
          const reply = toolResult?.archived
            ? "Archived this chat."
            : `Could not archive: ${toolResult?.error?.message ?? "unknown error"}`;
          writeChunk(res, chatChunk({ role: "assistant", content: reply }));
          writeChunk(
            res,
            chatChunk({}, "stop", { prompt_tokens: 150, completion_tokens: 8 }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        if (tools.includes("archive_chat") && promptChatId && text.toLowerCase().includes("archive")) {
          const callId = `call_archive_${requests.length}`;
          writeChunk(
            res,
            chatChunk({
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: callId,
                  type: "function",
                  function: { name: "archive_chat", arguments: "" },
                },
              ],
            }),
          );
          writeChunk(
            res,
            chatChunk({
              tool_calls: [
                {
                  index: 0,
                  function: {
                    arguments: JSON.stringify({ chatId: promptChatId }),
                  },
                },
              ],
            }),
          );
          writeChunk(
            res,
            chatChunk({}, "tool_calls", { prompt_tokens: 120, completion_tokens: 14 }),
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        writeChunk(res, chatChunk({ role: "assistant", content: "No archive tool available." }));
        writeChunk(res, chatChunk({}, "stop", { prompt_tokens: 100, completion_tokens: 6 }));
        res.write("data: [DONE]\n\n");
        res.end();
      });
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        port: typeof addr === "object" && addr ? addr.port : 0,
        requests,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

async function waitFor(win, expression, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const val = await win.webContents.executeJavaScript(expression);
      if (val) return val;
    } catch {
      // retry
    }
    await sleep(100);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

const checks = [];
function check(label, pass, detail = null) {
  checks.push({ label, pass: Boolean(pass), detail: detail ?? null });
  if (!pass) console.error(`[agent-archive-chat] FAIL ${label}${detail ? ` — ${detail}` : ""}`);
}

async function run() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const endpoint = await startFakeEndpoint();
  const baseUrl = `http://127.0.0.1:${endpoint.port}/v1`;
  const localPort = await freePort();
  const invitePort = await freePort();

  const userDataDir = path.join(artifactsDir, "agent-archive-userdata");
  const vaultDir = path.join(artifactsDir, "agent-archive-vault");
  const hermesHome = path.join(artifactsDir, "agent-archive-hermes");
  for (const dir of [userDataDir, vaultDir, hermesHome]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }

  process.env.LIFEQUEST_E2E = JSON.stringify({
    userData: userDataDir,
    mcpPorts: { local: localPort, invite: invitePort },
  });
  process.env.HERMES_HOME = hermesHome;
  process.env.PATH = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((dir) => dir && !fs.existsSync(path.join(dir, "hermes")))
    .join(path.delimiter);
  process.env.VITE_DEV_SERVER_URL = DEV_URL;

  const { bootForE2e } = await import("../dist-electron/main.js");
  const win = await bootForE2e();
  const js = (code) => win.webContents.executeJavaScript(code);

  await waitFor(win, "Boolean(window.lifequest)", "window.lifequest preload bridge");

  // Setup Pi companion + throwaway vault + three chats + one linked task.
  const setup = await js(`(async () => {
    const api = window.lifequest;
    await api.companionPiSettingsSave({
      baseUrl: ${JSON.stringify(baseUrl)},
      model: ${JSON.stringify(MODEL)},
      providerName: "Archive Rig",
    });
    await api.companionUseHarness("pi");
    await api.vaultCreate(${JSON.stringify(vaultDir)}, "Archive Rig Vault");
    await api.vaultOpen(${JSON.stringify(vaultDir)});
    const chatA = await api.companionSessionCreate("Wrap up Q1 budget");
    const chatB = await api.companionSessionCreate("Stay open chat");
    const chatPinned = await api.companionSessionCreate("Pinned weekly anchor");
    if (!chatA.ok || !chatB.ok || !chatPinned.ok) {
      throw new Error("Failed to create test sessions");
    }
    await api.companionSessionPatch(chatPinned.value.id, { pinned: true });
    const createdTask = await api.mapApply({
      type: "createTask",
      title: "Finish Q1 budget sheet",
      column: "in-progress",
      links: { chatIds: [chatA.value.id] },
    });
    if (!createdTask.ok) throw new Error("Failed to create linked task");
    const task = createdTask.value?.map?.tasks?.find((t) => t.title === "Finish Q1 budget sheet");
    return {
      chatA: chatA.value,
      chatB: chatB.value,
      chatPinned: chatPinned.value,
      taskId: task ? task.id : null,
    };
  })()`);

  // Reload renderer so ChatSessionsProvider loads the three seeded chats cleanly.
  await win.webContents.reload();
  await waitFor(win, "Boolean(window.lifequest)", "window.lifequest after reload");
  await waitFor(
    win,
    `Array.from(document.querySelectorAll(".chats-rail__label")).some((el) => (el.textContent || "").trim() === "Wrap up Q1 budget")`,
    "Wrap up Q1 budget row in sidebar",
  );
  await waitFor(
    win,
    `Array.from(document.querySelectorAll(".chats-rail__label")).some((el) => (el.textContent || "").trim() === "Stay open chat")`,
    "Stay open chat row in sidebar",
  );

  // Open chatA by clicking its sidebar row so it is the active tab.
  await js(`(() => {
    const items = Array.from(document.querySelectorAll(".chats-rail__item"));
    const target = items.find((li) => (li.querySelector(".chats-rail__label")?.textContent || "").trim() === "Wrap up Q1 budget");
    const btn = target?.querySelector("button");
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await sleep(300);

  // Drive a real companion turn on chatA asking it to archive this chat.
  const turnA = await js(`(async () => {
    const api = window.lifequest;
    return await api.companionChatStream({
      sessionId: ${JSON.stringify(setup.chatA.id)},
      input: "We are done, please archive this chat.",
      instructionsContext: {
        domainName: null,
        domainSlug: null,
        aboutMe: "",
        locked: false,
        vaultOpen: true,
      },
    });
  })()`);

  check("turn on chatA succeeded", Boolean(turnA?.ok), JSON.stringify(turnA));

  // Wait for chatA to disappear from the working sidebar via live IPC sync.
  await waitFor(
    win,
    `!Array.from(document.querySelectorAll(".chats-rail__label")).some((el) => (el.textContent || "").trim() === "Wrap up Q1 budget")`,
    "Wrap up Q1 budget to leave the working sidebar",
  );

  const firstReq = endpoint.requests[0] ?? null;
  const secondReq = endpoint.requests[1] ?? null;
  check(
    "archive_chat was advertised on the local companion MCP door",
    firstReq?.hasArchiveTool === true,
    JSON.stringify(firstReq),
  );
  check(
    "turn instructions carried the current chat id",
    firstReq?.promptChatId === setup.chatA.id,
    `got ${JSON.stringify(firstReq?.promptChatId)} expected ${JSON.stringify(setup.chatA.id)}`,
  );
  check(
    "archive_chat returned archived: true and completed the linked task",
    secondReq?.toolResult?.archived === true &&
      Array.isArray(secondReq?.toolResult?.completedTaskIds) &&
      secondReq.toolResult.completedTaskIds.includes(setup.taskId),
    JSON.stringify(secondReq?.toolResult),
  );

  const postArchiveState = await js(`(async () => {
    const api = window.lifequest;
    const rows = Array.from(document.querySelectorAll(".chats-rail__label")).map((el) =>
      (el.textContent || "").trim(),
    );
    const tabs = Array.from(document.querySelectorAll(".chat-tabs__tab")).map((el) =>
      (el.textContent || "").trim(),
    );
    const sessions = await api.companionSessionsList({ includeArchived: true });
    const snap = await api.vaultGetSnapshot();
    const task =
      (snap?.ok ? snap.value?.map?.tasks : snap?.map?.tasks)?.find(
        (t) => t.id === ${JSON.stringify(setup.taskId)},
      ) ?? null;
    return {
      rows,
      tabs,
      chatA: sessions.ok ? sessions.value.find((s) => s.id === ${JSON.stringify(setup.chatA.id)}) ?? null : null,
      taskColumn: task?.column ?? null,
    };
  })()`);

  check(
    "archived chat left the working sidebar while other chats remained",
    !postArchiveState.rows.includes("Wrap up Q1 budget") &&
      postArchiveState.rows.includes("Stay open chat"),
    JSON.stringify(postArchiveState.rows),
  );
  check(
    "archived chat tab closed in the tab strip",
    !postArchiveState.tabs.some((t) => t.includes("Wrap up Q1 budget")),
    JSON.stringify(postArchiveState.tabs),
  );
  check(
    "session store persisted archived: true",
    postArchiveState.chatA?.archived === true,
    JSON.stringify(postArchiveState.chatA),
  );
  check(
    "linked Task Manager task moved to done",
    postArchiveState.taskColumn === "done",
    `taskColumn=${JSON.stringify(postArchiveState.taskColumn)}`,
  );

  // Capture screenshot of the shipped studio after the companion archived chatA.
  const shot = await win.webContents.capturePage();
  fs.writeFileSync(SHOT_PATH, shot.toPNG());
  const shotBytes = fs.statSync(SHOT_PATH).size;
  check("screenshot artifact captured (>10 KB)", shotBytes > 10 * 1024, `${shotBytes} bytes`);

  // Now verify pinned chat protection: asking to archive chatPinned must refuse with PINNED.
  const reqCountBeforePinned = endpoint.requests.length;
  const turnPinned = await js(`(async () => {
    const api = window.lifequest;
    return await api.companionChatStream({
      sessionId: ${JSON.stringify(setup.chatPinned.id)},
      input: "Please archive this pinned chat.",
      instructionsContext: {
        domainName: null,
        domainSlug: null,
        aboutMe: "",
        locked: false,
        vaultOpen: true,
      },
    });
  })()`);
  check("turn on pinned chat completed", Boolean(turnPinned?.ok), JSON.stringify(turnPinned));

  const pinnedResultReq = endpoint.requests.slice(reqCountBeforePinned).find((r) => r.hasToolResult) ?? null;
  check(
    "archive_chat refused pinned chat with PINNED error",
    pinnedResultReq?.toolResult?.error?.code === "PINNED",
    JSON.stringify(pinnedResultReq?.toolResult),
  );

  const postPinnedState = await js(`(async () => {
    const api = window.lifequest;
    const rows = Array.from(document.querySelectorAll(".chats-rail__label")).map((el) =>
      (el.textContent || "").trim(),
    );
    const sessions = await api.companionSessionsList({ includeArchived: true });
    return {
      rows,
      chatPinned: sessions.ok
        ? sessions.value.find((s) => s.id === ${JSON.stringify(setup.chatPinned.id)}) ?? null
        : null,
    };
  })()`);
  check(
    "pinned chat stayed unarchived in session store and visible in sidebar",
    postPinnedState.chatPinned?.archived === false &&
      postPinnedState.rows.includes("Pinned weekly anchor"),
    JSON.stringify(postPinnedState),
  );

  const report = {
    ok: checks.every((c) => c.pass),
    ranAt: new Date().toISOString(),
    screenshot: SHOT_PATH,
    screenshotBytes: shotBytes,
    checks,
    requests: endpoint.requests,
  };
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await endpoint.close();
  app.exit(report.ok ? 0 : 1);
}

app.whenReady().then(() => {
  run().catch((err) => {
    console.error("[agent-archive-chat] fatal:", err);
    try {
      fs.mkdirSync(artifactsDir, { recursive: true });
      fs.writeFileSync(
        REPORT_PATH,
        `${JSON.stringify({ ok: false, error: String(err), checks }, null, 2)}\n`,
        "utf8",
      );
    } catch {
      // ignore
    }
    app.exit(1);
  });
});
