import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * Projects on the Execute wing, rendered by the real pages in a real layout
 * engine inside the real shell. The claims live in `e2e/projects.electron.mjs`
 * (mounted on the real `AppShell`/`NavRail`/`WingProvider` with a recording stub
 * vault); this file runs that driver and refuses a report that does not hold.
 *
 * The request this rig is about has four clauses, and each is measured:
 *
 *   Projects moves from Plan to Execute on the rail, and it is the Execute wing
 *   that owns `/projects`; the register shows every built-in attribute; the
 *   project's own page carries the header, the progress timeline, the context
 *   document and the tasks/signals/Decisions/log gathered around it; and
 *   "log progress" writes `addUpdate` through the page's own IPC call and the
 *   percent and timeline change on screen.
 *
 * The rig needs the Vite dev server — the harness page is TSX. With the server
 * down the test skips; `/root/.local/bin/lifequest-e2e <worktree>` runs the
 * suite correctly against this checkout. `LIFEQUEST_DEV_PORT` points the rig at a
 * server other than 5173.
 *
 * The artifact is `e2e/artifacts/projects.json` plus the `.png`s the driver
 * captures: same command, same claims, no eyeballing the app required.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = Number(process.env.LIFEQUEST_DEV_PORT ?? 5173);
const REPORT = path.join(desktopRoot, "e2e/artifacts/projects.json");
const SHOTS = [
  path.join(desktopRoot, "e2e/artifacts/projects.png"),
  path.join(desktopRoot, "e2e/artifacts/projects-execute-wing.png"),
  path.join(desktopRoot, "e2e/artifacts/projects-detail.png"),
  path.join(desktopRoot, "e2e/artifacts/projects-knowledge.png"),
  path.join(desktopRoot, "e2e/artifacts/projects-roadmap.png"),
  path.join(desktopRoot, "e2e/artifacts/projects-new-modal.png"),
  path.join(desktopRoot, "e2e/artifacts/projects-agents.png"),
];

/** Every claim the driver must have recorded, by name. */
const SCENARIOS = [
  "skin",
  "rail-execute",
  "rail-wing-tabs",
  "page-eyebrow",
  "new-project-inline",
  "modal-closed-by-default",
  "list-count",
  "list-attributes",
  "list-type",
  "list-filter",
  "list-filter-closed",
  "wing-tab-plan",
  "rail-plan",
  "wing-tab-execute",
  "wing-switch",
  "detail-route",
  "detail-header",
  "detail-source",
  "detail-kanban",
  "no-overflow",
  "detail-notebox-direct",
  "detail-notebox-promote",
  "detail-pin-rail",
  "detail-roadmap",
  "detail-repositories",
  "detail-context",
  "detail-add-section",
  "detail-attributes",
  "detail-progress",
  "detail-collated",
  "log-progress-range",
  "log-progress-note",
  "log-progress",
  "no-overflow-after-write",
  "delegate-triage",
  "delegate-submit",
  "agents-room",
  "workshop-sync",
  "playbook-rule-add",
  "playbook-save",
  "workshop-apply",
  "workshop-apply-timeline",
  "modal-opens",
  "modal-escape",
  "modal-backdrop",
  "modal-cancel-click",
  "modal-cancel",
  "modal-create-title",
  "modal-create-summary",
  "modal-create-context-open",
  "modal-create-context",
  "modal-create-submit",
  "modal-create",
  "modal-create-attrs",
  "clean",
];

const EXECUTE_RAIL = ["Projects", "Daily Schedule", "Task Manager"];
const PLAN_RAIL = ["Goals", "Life Map", "Blueprints"];

type RailRow = { label: string | null; href: string | null; active: boolean };
type Rect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
};
type NewButton = {
  label: string | null;
  type: string | null;
  rect: Rect;
  inHeader: boolean;
};
type ModalState = {
  role: string | null;
  ariaModal: string | null;
  labelledBy: string | null;
  labelledText: string | null;
  backdrop: boolean;
  backdropCoversViewport: boolean;
  formInside: boolean;
  formPresent: boolean;
  focused: string | null;
};
type Scenario = { name: string; pass: boolean; detail: string | null };
type ListRow = {
  id: string | null;
  title: string | null;
  type: string | null;
  status: string | null;
  priority: string | null;
  summary: string | null;
  goal: string | null;
  domain: string | null;
  target: string | null;
  next: string | null;
  progress: string | null;
};
type TimelineRow = { note: string | null; progress: string | null; actor: string | null };
type SourceLink = { text: string | null; href: string | null; target: string | null };
type Details = {
  title: string | null;
  summary: string | null;
  status: string | null;
  priority: string | null;
  goal: string | null;
  domain: string | null;
  start: string | null;
  target: string | null;
  projectType: string | null;
  source: string | null;
  sourceUrl: string | null;
};
type Detail = {
  title: string | null;
  status: string | null;
  statusData: string | null;
  summary: string | null;
  meta: string[];
  type: string | null;
  source: string | null;
  sourceLink: SourceLink | null;
  stateNote: string | null;
  nextAction: string | null;
  progress: string | null;
  progressData: string | null;
  timeline: TimelineRow[];
  contextPresent: boolean;
  contextText: string | null;
  details: Details | null;
  tasks: { type: string | null; summary: string | null }[];
  signals: { type: string | null; summary: string | null }[];
  decisions: { type: string | null; summary: string | null }[];
  log: { type: string | null; summary: string | null }[];
};
type Overflow = {
  document: { scrollWidth: number; clientWidth: number };
  content: { scrollWidth: number; clientWidth: number } | null;
  body: number;
};
type WorkshopAgentRun = {
  status: string | null;
  title: string | null;
  meta: string | null;
  chip: string | null;
  rule: string | null;
  report: string | null;
};
type WorkshopAgents = {
  connectorStatus: string | null;
  manager: string | null;
  connector: string | null;
  workspace: string | null;
  machine: string | null;
  provider: string | null;
  model: string | null;
  rules: (string | null)[];
  runs: WorkshopAgentRun[];
  playbookText: string | null;
  tabText: string | null;
};
type Report = {
  pass: boolean;
  failures: string[];
  what: string;
  checks: {
    scenarios: Scenario[];
    initial: {
      route: string | null;
      activeTab: string | null;
      tabs: { label: string | null; selected: boolean }[];
      rail: RailRow[];
      eyebrow: string | null;
      count: string | null;
      headingRect: Rect | null;
      headerRect: Rect | null;
      newButton: NewButton | null;
      rows: ListRow[];
    };
    wing: {
      plan: { activeTab: string | null; rail: RailRow[] };
      execute: { activeTab: string | null; rail: RailRow[] };
    };
    detail: Detail | null;
    afterLogProgress: {
      progress: string | null;
      timeline: TimelineRow[];
      call: { method: string; args: unknown[] } | null;
    };
    workshop: {
      delegateModal: {
        triage: string | null;
        connector: string | null;
        workspace: string | null;
        machine: string | null;
        provider: string | null;
        model: string | null;
        submitLabel: string | null;
        submitDisabled: boolean;
      } | null;
      delegateCall: Record<string, unknown> | null;
      agents: WorkshopAgents | null;
      delegateBadges: (string | null)[];
      syncCall: { method: string; args: unknown[] } | null;
      afterSync: WorkshopAgents | null;
      ruleCall: { method: string; args: unknown[] } | null;
      afterRule: WorkshopAgents | null;
      playbookCall: { method: string; args: unknown[] } | null;
      applyCall: { method: string; args: unknown[] } | null;
      afterApply: WorkshopAgents | null;
      timelineAfterApply: TimelineRow[];
    };
    newProject: {
      inline: NewButton | null;
      heading: Rect | null;
      header: Rect | null;
      closedByDefault: boolean;
      modal: ModalState | null;
      escape: { modalClosed: boolean; focus: string | null };
      backdrop: { modalClosed: boolean; focus: string | null };
      cancel: { modalClosed: boolean };
      create: {
        count: string | null;
        newRow: ListRow | null;
        call: { method: string; args: unknown[] } | null;
      };
    };
    overflow: { detail: Overflow; afterWrite: Overflow };
    screenshots: string[];
    unmodelled: string[];
    consoleErrors: string[];
  };
};

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(DEV_PORT, "127.0.0.1");
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/projects.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 240_000,
        // The driver's own log names the step it reached; inheriting stdio keeps
        // a crash legible instead of reducing it to a bare exit code.
        stdio: "inherit",
        env: {
          ...process.env,
          LIFEQUEST_E2E_URL: `http://127.0.0.1:${DEV_PORT}/e2e/projects.html`,
        },
      },
      (error) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

const labels = (rail: RailRow[]) => rail.map((row) => row.label);

describe("Projects on the Execute wing e2e", () => {
  it("is the register and the project page the spec asks for, in the shipped shell", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` ` +
          `(or set LIFEQUEST_DEV_PORT) to include this e2e`,
      );
      return;
    }

    const code = await runDriver();
    assert.equal(code, 0, "the projects driver reported a failure");
    assert.ok(fs.existsSync(REPORT), `the driver wrote no report at ${REPORT}`);

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(report.pass, true, `the report failed: ${report.failures.join("; ")}`);
    assert.deepEqual(report.failures, []);

    assert.deepEqual(
      report.checks.scenarios.map((scenario) => scenario.name),
      SCENARIOS,
      "the driver's claims moved",
    );
    for (const scenario of report.checks.scenarios) {
      assert.equal(scenario.pass, true, `${scenario.name}: ${scenario.detail}`);
    }

    // ── Projects lives on Execute, not Plan ─────────────────────────────────
    assert.equal(report.checks.initial.route, "/projects", "a cold load of /projects was somewhere else");
    assert.equal(report.checks.initial.activeTab, "Act", "the ship selected another wing for /projects");
    assert.deepEqual(
      report.checks.initial.tabs.map((tab) => tab.label),
      ["Home", "Define", "Plan", "Act", "Review"],
      "the rail's wings moved",
    );
    assert.deepEqual(labels(report.checks.initial.rail), EXECUTE_RAIL, "the Execute rail moved");
    assert.equal(report.checks.initial.rail[0]?.href, "/projects", "the Projects rail row points elsewhere");
    assert.equal(report.checks.initial.rail[0]?.active, true, "the Projects row is not the active one");
    assert.equal(report.checks.initial.eyebrow, "Projects", "the page's eyebrow does not read Projects");

    // ── The heading's New project button, measured as boxes ────────────────
    const newButton = report.checks.initial.newButton;
    const h1 = report.checks.initial.headingRect;
    const header = report.checks.initial.headerRect;
    assert.ok(newButton, "the Projects heading carries no New project button");
    assert.equal(newButton?.label, "New project", "the heading button is not labelled New project");
    assert.equal(newButton?.type, "button", "the heading button would submit a form");
    assert.equal(newButton?.inHeader, true, "the New project button is not in the page header");
    assert.ok(h1 && header, "the page header or its h1 was not measured");
    assert.ok(
      newButton.rect.top < h1.bottom && newButton.rect.bottom > h1.top,
      `the New project button is not on the h1's row: button ${JSON.stringify(newButton.rect)}, h1 ${JSON.stringify(h1)}`,
    );
    assert.ok(
      newButton.rect.left >= h1.right - 1,
      "the New project button is not to the right of the heading",
    );
    assert.ok(
      Math.abs(newButton.rect.centerY - h1.centerY) <= 6,
      `the New project button is not vertically aligned with the h1: button centre ${newButton.rect.centerY}, h1 centre ${h1.centerY}`,
    );
    assert.ok(
      header &&
        newButton.rect.left >= header.left - 1 &&
        newButton.rect.right <= header.right + 1 &&
        newButton.rect.top >= header.top - 1 &&
        newButton.rect.bottom <= header.bottom + 1,
      "the New project button sits outside the heading row's box",
    );

    // ── The composer is a modal: absent until the button is pressed ────────
    assert.equal(report.checks.newProject.closedByDefault, true, "the create form or modal is rendered before any click");

    // The Plan wing has its own three rows and no Projects.
    assert.deepEqual(labels(report.checks.wing.plan.rail), PLAN_RAIL, "the Plan rail moved");
    assert.equal(report.checks.wing.plan.activeTab, "Plan");
    assert.ok(
      !labels(report.checks.wing.plan.rail).includes("Projects"),
      "Projects is still drawn under Plan",
    );
    assert.deepEqual(labels(report.checks.wing.execute.rail), EXECUTE_RAIL, "the Execute rail moved after a switch");
    assert.equal(report.checks.wing.execute.activeTab, "Act");
    assert.equal(report.checks.wing.execute.rail[0]?.active, true, "the Projects row lost its active state");

    // ── The register shows the built-in attributes ──────────────────────────
    assert.equal(report.checks.initial.count, "4 projects", "the register's count is not the fixture's");
    assert.deepEqual(
      report.checks.initial.rows.map((row) => row.id),
      ["p-exec", "p-paused", "p-closed", "p-trip"],
      "the register's rows moved",
    );
    assert.deepEqual(
      report.checks.initial.rows.map((row) => row.type),
      ["Desktop/web", "Service", "Mobile App", "Physical product"],
      "the register does not show each project's type",
    );
    const [exec, paused, closed, trip] = report.checks.initial.rows;
    assert.equal(exec?.title, "Ship the Execute wing");
    assert.equal(exec?.status, "Active", "the active row's status chip is wrong");
    assert.equal(exec?.priority, "High priority", "the active row does not show its priority");
    assert.equal(exec?.goal, "Ship a calmer operating system", "the active row does not resolve its goal");
    assert.equal(exec?.domain, "Health", "the active row does not resolve its domain");
    assert.ok(String(exec?.target).includes("2026"), "the active row does not show its target date");
    assert.equal(exec?.next, "Next: Wire the rail and ship the rig", "the active row does not show its next action");
    assert.equal(exec?.progress, "60%", "the active row does not show its progress");
    assert.ok(String(exec?.summary).includes("Tools landed"), "the active row does not show its state note");
    assert.equal(paused?.status, "Paused");
    assert.equal(paused?.domain, "Unassigned", "an unassigned project did not say so");
    assert.equal(paused?.goal, "No goal", "a project with no goal did not say so");
    assert.equal(closed?.status, "Closed");
    assert.equal(closed?.progress, "100%");
    assert.equal(trip?.status, "Open");
    assert.equal(trip?.priority, "Low priority");

    // ── The project's own page ──────────────────────────────────────────────
    const detail = report.checks.detail;
    assert.ok(detail, "the driver recorded no detail page");
    assert.equal(detail?.title, "Ship the Execute wing");
    assert.equal(detail?.status, "Active");
    assert.equal(detail?.statusData, "active");
    assert.ok(String(detail?.summary).includes("Move Projects to Execute"), "the detail lost its summary");
    assert.ok(
      detail?.meta.some((line) => line.includes("Ship a calmer operating system")),
      "the detail does not resolve the goal's name",
    );
    assert.ok(detail?.meta.includes("Health"), "the detail does not resolve the domain's name");
    assert.ok(detail?.meta.includes("High priority"), "the detail does not show priority");
    assert.ok(detail?.meta.some((line) => line.includes("2026")), "the detail does not show its dates");
    assert.ok(String(detail?.stateNote).includes("Tools landed"), "the detail lost its state note");
    assert.equal(detail?.nextAction, "Wire the rail and ship the rig");
    assert.equal(detail?.progress, "60%");
    assert.equal(detail?.progressData, "60");

    // The idea's provenance, read off the detail header and its link.
    assert.equal(detail?.type, "Desktop/web", "the detail header does not show the project type");
    assert.equal(detail?.source, "From Hermes", "the detail header does not show where the idea came from");
    assert.equal(
      detail?.sourceLink?.href,
      "https://example.com/execute-wing",
      "the detail header's source link points elsewhere",
    );
    assert.equal(
      detail?.sourceLink?.text,
      "https://example.com/execute-wing",
      "the detail header's source link does not read as the URL",
    );
    assert.equal(
      detail?.sourceLink?.target,
      "_blank",
      "the detail header's source link does not open in a new tab",
    );

    assert.deepEqual(
      detail?.timeline.map((row) => row.note),
      ["Companion tools landed", "Kickoff and the schema landed"],
      "the timeline is not read newest-first from the file",
    );
    assert.deepEqual(detail?.timeline.map((row) => row.progress), ["60%", "25%"]);
    assert.ok(detail?.timeline.every((row) => row.actor === "Hermes"), "the timeline lost its actors");

    assert.equal(detail?.contextPresent, true, "the context editor is gone");
    assert.ok(String(detail?.contextText).includes("Context"), "the context editor does not hold the body");
    assert.ok(String(detail?.contextText).includes("get_project"), "the context editor lost the body's prose");

    assert.deepEqual(detail?.details, {
      title: "Ship the Execute wing",
      summary: "Move Projects to Execute and make it agent-readable",
      status: "active",
      priority: "high",
      goal: "g-exec",
      domain: "health",
      start: "2026-10-01",
      target: "2026-12-31",
      projectType: "Desktop/web",
      source: "Hermes",
      sourceUrl: "https://example.com/execute-wing",
    });

    // ── The collated context ────────────────────────────────────────────────
    assert.ok(
      detail?.tasks.some((row) => row.summary === "Write the MCP door test") &&
        detail?.tasks.some((row) => row.summary === "Move Projects into the Execute rail"),
      "the tasks linked by links.projectId are not on the project Kanban board",
    );
    assert.ok(
      detail?.signals.some((row) => String(row.summary).includes("Direct project note")),
      "a direct project-tagged Notebox signal is not collated",
    );
    assert.ok(
      detail?.signals.some((row) => String(row.summary).includes("Projects should collate")),
      "a signal reached through a linked task is not collated",
    );
    assert.ok(
      detail?.signals.some((row) => String(row.summary).includes("The rail reads Execute now")),
      "the second linked signal is not collated",
    );
    assert.equal(detail?.decisions.length, 2, "the Decisions filed against this project are not collated");
    assert.ok(
      detail?.decisions.some((row) => String(row.summary).includes("Create project: Ship the Execute wing")),
      "the create Decision is not collated",
    );
    assert.ok(
      !detail?.decisions.some((row) => String(row.summary).includes("Pause Renew the studio lease")),
      "another project's Decision leaked onto this page",
    );
    assert.deepEqual(
      detail?.log.map((row) => row.type),
      ["project.updated", "project.created"],
      "the project's log lines are not collated",
    );

    // ── Log progress writes addUpdate through the page's own call ──────────
    assert.equal(report.checks.afterLogProgress.progress, "75%", "the percent did not change");
    assert.equal(report.checks.afterLogProgress.timeline.length, 3, "the timeline did not gain the entry");
    assert.equal(
      report.checks.afterLogProgress.timeline[0]?.note,
      "Shipped the rig and proved the wing",
      "the new timeline entry is not first",
    );
    assert.equal(report.checks.afterLogProgress.timeline[0]?.progress, "75%");
    const call = report.checks.afterLogProgress.call;
    assert.ok(call, "the page wrote no projectsUpdate call");
    assert.equal(call?.args[0], "p-exec");
    const patch = call?.args[1] as { progress?: number; addUpdate?: { note?: string; progress?: number } };
    assert.equal(patch.progress, 75, "the write did not carry the percent");
    assert.equal(patch.addUpdate?.note, "Shipped the rig and proved the wing");
    assert.equal(patch.addUpdate?.progress, 75);

    // ── Phase 2: triage, delegation, playbook, and workshop runs ───────────
    const workshop = report.checks.workshop;
    const modalState = workshop.delegateModal;
    assert.ok(modalState, "the delegate modal did not open");
    assert.ok(
      String(modalState?.triage).includes('Matched rule "door, mcp" (door)'),
      "the delegate modal did not show the Playbook rule that routed the task",
    );
    assert.ok(String(modalState?.triage).includes("Manager: Hermes"), "the modal lost the project manager");
    assert.equal(modalState?.connector, "cloudroom");
    assert.equal(modalState?.workspace, "proj_lifequest");
    assert.equal(modalState?.machine, "cloud");
    assert.equal(modalState?.provider, "google");
    assert.equal(modalState?.model, "Gemini Neon");
    assert.equal(modalState?.submitLabel, "Spin up Cloudroom thread");

    const delegateCall = workshop.delegateCall;
    assert.ok(delegateCall, "the delegate modal did not call workshopDelegate");
    assert.equal(delegateCall?.projectId, "p-exec");
    assert.equal(delegateCall?.taskId, "t-door");
    assert.equal(delegateCall?.connector, "cloudroom");
    assert.equal(delegateCall?.workspaceRef, "proj_lifequest");
    assert.equal(delegateCall?.machine, "cloud");
    assert.equal(delegateCall?.provider, "google");
    assert.equal(delegateCall?.model, "Gemini Neon");
    assert.equal(delegateCall?.extraNote, "Prove the MCP door over real HTTP.");
    assert.equal((delegateCall?.saveAsRule as { match?: string } | null)?.match, "mcp, door");
    assert.ok(
      workshop.delegateBadges.some(
        (line) => String(line).includes("Gemini Neon") && String(line).includes("running"),
      ),
      `the delegated card carried no live workshop badge: ${JSON.stringify(workshop.delegateBadges)}`,
    );

    const agents = workshop.agents;
    assert.ok(agents, "the Agents room did not render");
    assert.equal(agents?.connectorStatus, "Cloudroom ready");
    assert.equal(agents?.manager, "connected:ca-hermes", "the assigned manager agent did not persist");
    assert.equal(agents?.workspace, "proj_lifequest");
    assert.equal(agents?.model, "opencode-go:deepseek-v4.1-flash");
    assert.ok(
      String(agents?.playbookText).includes("Always run the E2E rig"),
      "the Playbook corpus was not rendered in the Agents room",
    );
    assert.equal(agents?.rules.length, 2, "the remembered routing rule was not saved");
    assert.ok(
      agents?.rules.some((rule) => String(rule).includes("mcp, door")),
      "the remembered rule is not listed in the Playbook",
    );
    assert.equal(agents?.runs.length, 1);
    assert.equal(agents?.runs[0]?.title, "Write the MCP door test");
    assert.equal(agents?.runs[0]?.status, "running");
    assert.ok(String(agents?.runs[0]?.meta).includes("thr_workshop_1"), "the run lost its Cloudroom thread id");
    assert.ok(String(agents?.runs[0]?.meta).includes("Gemini Neon"), "the run lost its routed model");

    assert.equal(workshop.syncCall?.args[0], "p-exec");
    assert.equal(workshop.syncCall?.args[1], "run-1");
    assert.equal(workshop.afterSync?.runs[0]?.status, "idle");
    assert.equal(workshop.afterSync?.runs[0]?.chip, "Report ready");
    assert.ok(
      String(workshop.afterSync?.runs[0]?.report).includes("Workshop report"),
      "syncing the run did not surface the worker report",
    );

    const rulePatch = workshop.ruleCall?.args[1] as
      | { delegation?: { rules?: { match?: string; model?: string | null }[] } }
      | undefined;
    assert.equal(rulePatch?.delegation?.rules?.length, 3, "adding a rule did not write the whole rule list");
    assert.ok(
      rulePatch?.delegation?.rules?.some((rule) => rule.match === "architecture, ui" && rule.model === "Gemini Neon"),
      "the new rule was not written through projectsUpdate",
    );

    const playbookPatch = workshop.playbookCall?.args[1] as
      | { delegation?: { playbookMarkdown?: string } }
      | undefined;
    assert.ok(
      String(playbookPatch?.delegation?.playbookMarkdown).includes(
        "Run npm run typecheck before every handover.",
      ),
      "saving the Playbook corpus did not carry the edited markdown",
    );

    assert.equal(workshop.applyCall?.args[0]?.runId, "run-1");
    assert.equal(workshop.applyCall?.args[0]?.markTaskDone, true);
    assert.equal(workshop.afterApply?.runs[0]?.status, "done");
    assert.equal(workshop.afterApply?.runs[0]?.chip, "Done");
    assert.ok(
      workshop.timelineAfterApply.some((row) =>
        String(row.note).includes('Workshop completed "Write the MCP door test"'),
      ),
      "accepting the report did not log a timeline entry",
    );

    // ── The New-project modal: open, Escape, scrim, Cancel, create ─────────
    const modal = report.checks.newProject.modal;
    assert.ok(modal, "the New project button opened no modal");
    assert.equal(modal?.role, "dialog", "the popup is not a dialog");
    assert.equal(modal?.ariaModal, "true", "the dialog is not marked modal");
    assert.equal(modal?.labelledBy, "new-project-title", "the dialog is not labelled by its heading");
    assert.equal(modal?.labelledText, "New project", "the dialog's label is not New project");
    assert.equal(modal?.backdrop, true, "the modal has no backdrop");
    assert.equal(modal?.backdropCoversViewport, true, "the backdrop does not cover the window");
    assert.equal(modal?.formInside, true, "the create form is not inside the dialog");
    assert.equal(modal?.focused, "project-create-title", "focus did not land on the title field");

    assert.equal(report.checks.newProject.escape.modalClosed, true, "Escape did not close the modal");
    assert.equal(
      report.checks.newProject.escape.focus,
      "project-new",
      "Escape did not return focus to the New project button",
    );
    assert.equal(report.checks.newProject.backdrop.modalClosed, true, "a press on the scrim did not close the modal");
    assert.equal(
      report.checks.newProject.backdrop.focus,
      "project-new",
      "a scrim close did not return focus to the New project button",
    );
    assert.equal(report.checks.newProject.cancel.modalClosed, true, "Cancel did not close the modal");

    const creation = report.checks.newProject.create;
    assert.equal(creation.count, "5 projects", "the register's count did not gain the created project");
    assert.equal(creation.newRow?.title, "Draft the winter plan", "the created project is not the register's first row");
    const createArg = creation.call?.args[0] as {
      title?: string;
      summary?: string;
      bodyMarkdown?: string;
      projectType?: string | null;
      source?: string | null;
      sourceUrl?: string | null;
    };
    assert.ok(creation.call, "submitting the modal wrote no projectsCreate call");
    assert.equal(creation.call?.method, "projectsCreate");
    assert.equal(createArg?.title, "Draft the winter plan");
    assert.equal(createArg?.summary, "Three weeks, one bag, no laptop", "the one attribute was not carried");
    assert.ok(
      String(createArg?.bodyMarkdown).includes("Book the flights before the fare rises."),
      "the context document was not carried",
    );
    assert.equal(createArg?.projectType, "YouTube", "the created project's type was not carried");
    assert.equal(createArg?.source, "A friend's channel", "the created project's source was not carried");
    assert.equal(createArg?.sourceUrl, "https://example.com/winter-plan", "the created project's source link was not carried");
    assert.equal(
      creation.newRow?.type,
      "YouTube",
      "the new first row does not show the created project's type",
    );
    // ── Nothing paints sideways at the sheet width ─────────────────────────
    for (const [label, overflow] of Object.entries(report.checks.overflow)) {
      assert.ok(
        overflow.document.scrollWidth <= overflow.document.clientWidth + 1,
        `the ${label} page overflows sideways: ${overflow.document.scrollWidth} in ${overflow.document.clientWidth}`,
      );
      assert.ok(overflow.content, `the ${label} page has no sheet scroller`);
      assert.ok(
        (overflow.content?.scrollWidth ?? 0) <= (overflow.content?.clientWidth ?? 0) + 1,
        `the ${label} page's sheet overflows: ${overflow.content?.scrollWidth} in ${overflow.content?.clientWidth}`,
      );
    }

    // ── The artifact: real captures, and a clean page ──────────────────────
    assert.deepEqual(report.checks.screenshots, SHOTS, "the driver captured other files");
    for (const shot of SHOTS) {
      assert.ok(fs.existsSync(shot), `the driver captured no ${path.basename(shot)}`);
      assert.ok(fs.statSync(shot).size > 10_000, `${path.basename(shot)} is too small to be a real capture`);
    }
    assert.deepEqual(report.checks.consoleErrors, [], "a page logged a console error");
    assert.deepEqual(
      report.checks.unmodelled.filter(
        (name) => !/^companion/.test(name) && !/^onCompanion/.test(name),
      ),
      [],
      "a page reached for an unmodelled bridge method",
    );
  });
});
