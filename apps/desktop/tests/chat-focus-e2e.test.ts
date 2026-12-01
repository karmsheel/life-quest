import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");
const REPORT = path.join(ARTIFACTS, "chat-focus.json");
const FOCUS_SHOT = path.join(ARTIFACTS, "chat-focus.png");
/** The contract's readable measure: 56rem at the bench's 16px root. */
const MEASURE = 56 * 16;
/** `--dock-actions-width`: the shipped 22.5rem dock's composer box, 20.55rem. */
const ACTIONS_MEASURE = 20.55 * 16;

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type Rect = { box: Box; display: string; visibility: string; visible: boolean };

type ControlState = {
  found: boolean;
  tag?: string;
  testid?: string | null;
  classes?: string;
  label?: string | null;
  title?: string | null;
  pressed?: string | null;
  icon?: string | null;
  background?: string;
  color?: string;
  box?: Box;
  display?: string;
  visibility?: string;
};

/** The dock's bottom action bar: the card the mode's door lives in. */
type BarState = {
  className: string;
  box: Box;
  width: string;
  maxWidth: string;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  borderRadius: string;
  border: { top: number; right: number; bottom: number; left: number };
  paddingLeft: number;
  paddingRight: number;
  paddingTop: number;
  paddingBottom: number;
  background: string;
  overflow: { scrollWidth: number; clientWidth: number };
  containsControl: boolean;
  controlIndex: number;
  noteboxIndex: number;
  noteboxBox: Box | null;
  noteboxRest: { background: string; color: string } | null;
  newChatBox: Box | null;
  shortcutsBox: Box | null;
  labels: (string | null)[];
  children: {
    classes: string;
    label: string | null;
    box: Box;
    inside: boolean;
  }[];
};

/** The composer box: the measure the action bar has to keep. */
type ComposerBoxState = { box: Box; maxWidth: string; width: string } | null;

/** The window strip: the shipped three, and the duplicate that must not return. */
type StripState = {
  present: boolean;
  box: Box | null;
  childCount: number;
  classes: string[];
  testids: (string | null)[];
  /** Any `.chat-focus-toggle` inside `.window-titlebar__trailing`. */
  holdsChatFocus: boolean;
  /** `[data-testid="titlebar-main-page"]` anywhere in the document. */
  hasMainPageControl: boolean;
  /** Any aria-label/title still saying "…main page". */
  staleMainPageLabels: string[];
};

type MeasureState = {
  box: Box;
  display: string;
  visibility: string;
  maxWidth: string;
  width: string;
  marginLeft: string;
  marginRight: string;
} | null;

type FocusState = {
  viewport: { width: number; height: number };
  tokens: {
    track: number;
    collapsedTrack: number;
    frame: number;
    titlebarHeight: number;
    rootFontSize: number;
  };
  route: string | null;
  /** The stub page the sheet is painting, not the route in the address bar. */
  page: string | null;
  keys: {
    key: string;
    ctrl: boolean;
    shift: boolean;
    alt: boolean;
    meta: boolean;
    trusted: boolean;
  }[] | null;
  shell: {
    className: string;
    gridTemplateColumns: string;
    box: Box;
  } | null;
  rail: { box: Box; display: string } | null;
  main: { box: Box; display: string; visibility: string } | null;
  chat: {
    box: Box;
    display: string;
    visibility: string;
    className: string;
  } | null;
  launcher: { box: Box; position: string } | null;
  divider: { present: boolean; box: Box | null };
  dockControl: ControlState;
  strip: StripState;
  bar: BarState;
  composerBox: ComposerBoxState;
  topRowCopy: { tabs: number; header: number };
  topRow: {
    className: string;
    isTabs: boolean;
    isHeader: boolean;
    box: Box;
    holdsControl: boolean;
    fullScreenControls: number;
    children: { classes: string; box: Box; holdsControl: boolean }[];
  } | null;
  cluster: {
    tag: string;
    classes: string;
    testid: string | null;
    label: string | null;
    icon: string | null;
    box: Box;
  }[];
  content: {
    tabs: Rect | null;
    header: Rect | null;
    messages: Rect | null;
    composer: Rect | null;
    actions: Rect | null;
  };
  measure: { body: MeasureState; footer: MeasureState };
  owners: {
    mainArea: string | null;
    bottomRight: string | null;
    bottomLeft: string | null;
    trailingInner: string | null;
  };
  overflow: { scrollWidth: number; clientWidth: number };
  vaultName?: string;
};

type Scenario = { name: string; pass: boolean; failures: string[] };

type Report = {
  pass: boolean;
  failures: string[];
  vaultName: string;
  tokens: FocusState["tokens"];
  viewport: { width: number; height: number };
  initial: FocusState;
  focusedViaDock: FocusState;
  restoredAfterDock: FocusState;
  shortcutFocused: FocusState;
  shortcutRestored: FocusState;
  collapsedFromFocus: FocusState;
  focusFromCollapsed: FocusState;
  restoredFromCollapsed: FocusState;
  railCollapsedBase: FocusState;
  railCollapsedFocused: FocusState;
  railCollapsedRestored: FocusState;
  railRestored: FocusState;
  sideLeftBase: FocusState;
  sideLeftFocused: FocusState;
  sideLeftRestored: FocusState;
  finalRestored: FocusState;
  narrowDock: FocusState;
  narrowRestored: FocusState;
  sameRowWalk: FocusState;
  pageWalk: FocusState;
  pageWalkBack: FocusState;
  scenarios: Scenario[];
  screenshots: string[];
};

/**
 * The full-screen chat rig measures the real shell in a real Electron window, so
 * it needs the Vite dev server. With the server down the test skips; the
 * canonical `./bin/agent-cli e2e run` invocation starts one.
 */
function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: "127.0.0.1" });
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
      [path.join(desktopRoot, "e2e/chat-focus.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000 },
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

const isZero = (value: string | undefined) => parseFloat(value ?? "0") === 0;
const near = (a: number | undefined, b: number | undefined, tolerance = 1) =>
  typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= tolerance;

function classesOf(state: FocusState): string {
  return String(state.shell?.className ?? "");
}

function shellBox(state: FocusState): Box | undefined {
  return state.shell?.box;
}

/** The window strip's three controls, and the duplicate that must not return. */
function assertStrip(label: string, state: FocusState) {
  const strip = state.strip;
  assert.ok(strip, `${label}: the window strip was not sampled`);
  assert.equal(
    strip.present,
    true,
    `${label}: the window strip draws no trailing cluster`,
  );
  const classes = strip.classes ?? [];
  assert.equal(
    strip.childCount,
    3,
    `${label}: the strip's trailing cluster is not the shipped three (${JSON.stringify(classes)})`,
  );
  assert.equal(
    classes.length,
    3,
    `${label}: the strip's trailing cluster is not the shipped three (${JSON.stringify(classes)})`,
  );
  assert.match(
    String(classes[0] ?? ""),
    /layouts-menu__trigger/,
    `${label}: the layouts control does not lead the strip's cluster (${classes[0]})`,
  );
  assert.match(
    String(classes[1] ?? ""),
    /theme-mode-toggle/,
    `${label}: the day/night control does not follow the layouts control (${classes[1]})`,
  );
  assert.match(
    String(classes[2] ?? ""),
    /settings-menu/,
    `${label}: the settings menu does not trail the strip's cluster (${classes[2]})`,
  );
  assert.equal(
    strip.holdsChatFocus,
    false,
    `${label}: the strip carries a full-screen control again (${JSON.stringify(strip.testids)})`,
  );
  assert.equal(
    strip.hasMainPageControl,
    false,
    `${label}: [data-testid="titlebar-main-page"] is back in the strip`,
  );
  assert.deepEqual(
    strip.staleMainPageLabels,
    [],
    `${label}: a Collapse/Restore main page label survives (${JSON.stringify(strip.staleMainPageLabels)})`,
  );
  const boxes = state.cluster ?? [];
  assert.equal(
    boxes.length,
    3,
    `${label}: the strip's three controls were not measured (${JSON.stringify(boxes)})`,
  );
  for (let index = 1; index < boxes.length; index += 1) {
    assert.ok(
      boxes[index - 1]!.box.right <= boxes[index]!.box.left,
      `${label}: trailing control ${index} is drawn before the one it follows (${JSON.stringify(
        boxes.map((entry) => entry.box),
      )})`,
    );
  }
}

/**
 * The mode's one door: the dock's bottom action bar. Placement is asserted (the
 * slot immediately after the Notebox), the card's measure against the composer
 * box, and the top row's negative — neither the strip nor the header carries a
 * copy any more.
 */
function assertDoors(label: string, state: FocusState, focused: boolean) {
  const expectedLabel = focused ? "Exit full screen chat" : "Full screen chat";
  const expectedIcon = focused ? "lucide-minimize-2" : "lucide-maximize-2";
  const expectedPressed = focused ? "true" : "false";

  const dock = state.dockControl;
  const bar = state.bar;
  const chat = state.chat?.box;
  const composerBox = state.composerBox?.box;
  assert.equal(dock.found, true, `${label}: the dock's bottom bar has no full-screen control`);
  assert.match(
    String(dock.classes ?? ""),
    /chat-focus-toggle/,
    `${label}: the dock control is not marked chat-focus-toggle (${dock.classes})`,
  );
  assert.match(
    String(dock.classes ?? ""),
    /chat-panel__action/,
    `${label}: the dock control is not one of the bar's action slots (${dock.classes})`,
  );
  assert.equal(
    dock.label,
    expectedLabel,
    `${label}: the dock control names the wrong move (${dock.label})`,
  );
  assert.equal(
    dock.title,
    expectedLabel,
    `${label}: the dock control's title names the wrong move (${dock.title})`,
  );
  assert.equal(
    dock.pressed,
    expectedPressed,
    `${label}: the dock control's aria-pressed does not follow the mode (${dock.pressed})`,
  );
  assert.match(
    String(dock.icon ?? ""),
    new RegExp(expectedIcon),
    `${label}: the dock control wears the wrong icon (${dock.icon})`,
  );

  // The bar's leading group, in DOM order and on screen: New chat, the Notebox,
  // then the door. "Next to the Notebox" is the slot immediately after it.
  assert.ok(bar, `${label}: the dock has no bottom action bar`);
  assert.equal(
    bar.containsControl,
    true,
    `${label}: the door is not inside the bottom action bar`,
  );
  // The mode is stated by the turned-around glyph, not by a selected fill: the
  // slot keeps the bar's resting ink even while aria-pressed is true.
  assert.ok(
    bar.noteboxRest &&
      dock.background === bar.noteboxRest.background &&
      dock.color === bar.noteboxRest.color,
    `${label}: the full-screen door does not rest like the bar's other actions (${JSON.stringify({ background: dock.background, color: dock.color })} vs Notebox ${JSON.stringify(bar.noteboxRest)})`,
  );
  assert.equal(
    bar.controlIndex,
    bar.noteboxIndex + 1,
    `${label}: the door is not the slot immediately after the Notebox (control ${bar.controlIndex}, Notebox ${bar.noteboxIndex}; slots ${JSON.stringify(bar.labels)})`,
  );
  assert.ok(
    bar.noteboxBox !== null && dock.box,
    `${label}: the door or the Notebox was not measured`,
  );
  assert.ok(
    bar.newChatBox !== null && bar.shortcutsBox !== null,
    `${label}: the door's row was not measured`,
  );
  // The bar spreads its seven slots evenly, so the door's gap to the Notebox
  // matches the gaps on either side of the pair. The 8px cap this used to
  // assert was the two-group layout's spacing, retired with `space-between`.
  const beforeGap = bar.noteboxBox.left - bar.newChatBox.right;
  const doorGap = dock.box.left - bar.noteboxBox.right;
  const afterGap = bar.shortcutsBox.left - dock.box.right;
  assert.ok(
    bar.noteboxBox.right <= dock.box.left &&
      near(doorGap, beforeGap, 1.5) &&
      near(doorGap, afterGap, 1.5),
    `${label}: the door does not sit in the bar's even slot after the Notebox (gaps ${JSON.stringify({ before: beforeGap, door: doorGap, after: afterGap })})`,
  );
  assert.ok(
    bar.newChatBox !== null &&
      bar.shortcutsBox !== null &&
      bar.newChatBox.left < bar.noteboxBox.left &&
      dock.box.right < bar.shortcutsBox.left,
    `${label}: the door left the bar's leading group (${JSON.stringify({ newChat: bar.newChatBox, door: dock.box, shortcuts: bar.shortcutsBox })})`,
  );

  // The top row is not a door any more.
  assert.equal(
    state.topRowCopy.tabs,
    0,
    `${label}: the tab strip carries a full-screen control again`,
  );
  assert.equal(
    state.topRowCopy.header,
    0,
    `${label}: a header row carries a full-screen control again`,
  );
  assert.equal(
    state.topRow?.holdsControl,
    false,
    `${label}: the top row still contains the full-screen control`,
  );
  assert.equal(
    state.topRow?.isTabs,
    true,
    `${label}: the dock's top row is not the tab strip (${state.topRow?.className})`,
  );

  // The card: its own measure, floating inside the dock with a margin on every
  // side and the composer's soft corner. A wide composer grows around it; the
  // chrome does not stretch with the field.
  assert.ok(chat, `${label}: the dock has no box to measure the bar against`);
  assert.ok(composerBox, `${label}: the composer box was not found`);
  assert.ok(
    near(bar.box.width, Math.min(ACTIONS_MEASURE, composerBox.width), 2) &&
      near(
        bar.box.left + bar.box.right,
        composerBox.left + composerBox.right,
        4,
      ) &&
      bar.box.left >= composerBox.left - 1 &&
      bar.box.right <= composerBox.right + 1,
    `${label}: the bar does not keep its own measure centred on the composer box (${JSON.stringify(bar.box)} vs ${JSON.stringify(composerBox)})`,
  );
  assert.ok(
    composerBox.width <= ACTIONS_MEASURE + 2 ||
      (near(bar.box.width, ACTIONS_MEASURE, 2) &&
        bar.box.width < composerBox.width - 12),
    `${label}: a wider composer stretched the dock's chrome (${JSON.stringify(bar.box)} vs ${JSON.stringify(composerBox)})`,
  );
  assert.ok(
    bar.box.left >= chat.left + 4 && bar.box.right <= chat.right - 4,
    `${label}: the bar reaches past the dock's edges (${JSON.stringify(bar.box)} in ${JSON.stringify(chat)})`,
  );
  assert.ok(
    bar.box.top > (state.measure.footer?.box.bottom ?? bar.box.top) &&
      bar.box.bottom < chat.bottom &&
      chat.bottom - bar.box.bottom >= 4,
    `${label}: the bar does not float with a margin on every side (${JSON.stringify(bar.box)}, composer band ${JSON.stringify(state.measure.footer?.box)})`,
  );
  assert.equal(
    bar.border.top,
    1,
    `${label}: the bar has no top hairline (${bar.border.top})`,
  );
  assert.equal(
    bar.border.right,
    1,
    `${label}: the bar has no right hairline (${bar.border.right})`,
  );
  assert.equal(
    bar.border.bottom,
    1,
    `${label}: the bar has no bottom hairline (${bar.border.bottom})`,
  );
  assert.equal(
    bar.border.left,
    1,
    `${label}: the bar has no left hairline (${bar.border.left})`,
  );
  assert.ok(
    parseFloat(bar.borderRadius) > 2,
    `${label}: the bar's corners are not rounded (${bar.borderRadius})`,
  );
  assert.ok(
    bar.overflow.scrollWidth <= bar.overflow.clientWidth + 1,
    `${label}: the bar's row overflows its card (${JSON.stringify(bar.overflow)})`,
  );
  assert.ok(
    bar.children.every((child) => child.inside),
    `${label}: a control spills out of the bar's card (${JSON.stringify(bar.children)})`,
  );

  assertStrip(label, state);
}

/** The mode's layout, restated against the contract. */
function assertFocused(label: string, state: FocusState, base: FocusState) {
  const viewport = state.viewport;
  const rail = state.rail;
  const chat = state.chat;

  assert.match(
    classesOf(state),
    /shell--chat-focus/,
    `${label}: the shell does not wear shell--chat-focus (${classesOf(state)})`,
  );
  assert.match(
    classesOf(state),
    /shell--chat-open/,
    `${label}: the dock is not reported open in the mode (${classesOf(state)})`,
  );
  assert.doesNotMatch(
    classesOf(state),
    /shell--chat-collapsed/,
    `${label}: the dock is reported collapsed in the mode (${classesOf(state)})`,
  );

  assert.ok(rail, `${label}: the rail left the shell in the mode`);
  assert.equal(rail.box.left, 0, `${label}: the rail left the window's leading edge`);
  assert.equal(rail.box.top, 0, `${label}: the rail left the window's top edge`);
  assert.equal(
    rail.box.bottom,
    viewport.height,
    `${label}: the rail stopped short of the window bottom`,
  );
  assert.deepEqual(
    rail.box,
    base.rail?.box,
    `${label}: the rail did not keep its pre-mode box`,
  );

  const mainPainted =
    state.main !== null &&
    state.main.display !== "none" &&
    state.main.visibility !== "hidden" &&
    state.main.box.width > 0 &&
    state.main.box.height > 0;
  assert.equal(mainPainted, false, `${label}: the page is still painted (${JSON.stringify(state.main)})`);
  assert.equal(
    state.owners.mainArea,
    "dock",
    `${label}: the workspace beside the rail is not the dock (${state.owners.mainArea})`,
  );

  assert.ok(chat, `${label}: the dock is not on screen in the mode`);
  assert.equal(chat.display !== "none", true, `${label}: the dock is not painted`);
  assert.equal(chat.box.left, rail.box.right, `${label}: the dock does not start at the rail's trailing edge`);
  assert.equal(
    chat.box.right,
    viewport.width,
    `${label}: the dock stopped short of the window's trailing edge (${chat.box.right}px vs ${viewport.width}px)`,
  );
  assert.equal(
    chat.box.top,
    state.tokens.titlebarHeight,
    `${label}: the dock does not meet the window strip (${chat.box.top}px vs ${state.tokens.titlebarHeight}px)`,
  );
  assert.equal(
    chat.box.bottom,
    viewport.height,
    `${label}: the dock stopped short of the window bottom (${chat.box.bottom}px vs ${viewport.height}px)`,
  );
  assert.equal(
    chat.box.width,
    viewport.width - rail.box.width,
    `${label}: the dock does not fill the workspace right of the rail (${chat.box.width}px)`,
  );
  assert.equal(state.divider.present, false, `${label}: the divider is still drawn in the mode`);
  assert.equal(state.launcher, null, `${label}: the launcher is on screen in the mode`);

  // The dock's content is still drawn, and the full-width rows stay full width.
  for (const [name, rect] of Object.entries(state.content)) {
    assert.ok(rect, `${label}: the dock does not draw its ${name}`);
    assert.equal(rect.visible, true, `${label}: the dock's ${name} is not visible (${JSON.stringify(rect)})`);
  }
  for (const [name, rect] of [
    ["tab strip", state.content.tabs],
    ["header", state.content.header],
  ] as const) {
    assert.ok(rect, `${label}: the dock does not draw its ${name}`);
    assert.ok(
      near(rect.box.width, chat.box.width),
      `${label}: the ${name} is not full width (${rect.box.width}px vs ${chat.box.width}px)`,
    );
  }
  // The action bar is not chrome across the glass: it keeps its own measure,
  // centred on the composer box, so the mode's wider field does not stretch it.
  assert.ok(state.composerBox, `${label}: the composer box was not found in the mode`);
  assert.ok(
    near(state.bar.box.width, ACTIONS_MEASURE, 2) &&
      near(
        state.bar.box.left + state.bar.box.right,
        state.composerBox.box.left + state.composerBox.box.right,
        4,
      ) &&
      state.bar.box.width < state.composerBox.box.width - 12 &&
      state.bar.box.width < chat.box.width - 8,
    `${label}: the action bar did not keep its own measure centred on the composer box (${JSON.stringify(state.bar.box)} vs ${JSON.stringify(state.composerBox.box)} in ${JSON.stringify(chat.box)})`,
  );

  // The readable measure: width 100%, max-width 56rem, centred.
  for (const [name, measure] of [
    ["transcript", state.measure.body],
    ["composer band", state.measure.footer],
  ] as const) {
    assert.ok(measure, `${label}: the ${name} was not found in the mode`);
    assert.equal(
      measure.maxWidth,
      `${MEASURE}px`,
      `${label}: the ${name} does not carry max-width: 56rem (${measure.maxWidth})`,
    );
    assert.ok(
      near(measure.box.width, MEASURE),
      `${label}: the ${name} is not the readable measure wide (${measure.box.width}px vs ${MEASURE}px)`,
    );
    assert.ok(
      near(parseFloat(measure.marginLeft), parseFloat(measure.marginRight)),
      `${label}: the ${name} is not centred by equal margins (${measure.marginLeft}/${measure.marginRight})`,
    );
    assert.ok(
      near(measure.box.left + measure.box.right, chat.box.left + chat.box.right, 2),
      `${label}: the ${name} is not centred in the dock (${measure.box.left}..${measure.box.right} in ${chat.box.left}..${chat.box.right})`,
    );
  }

  assert.equal(
    state.owners.bottomRight,
    "dock",
    `${label}: the window's bottom-right corner is not the dock's (${state.owners.bottomRight})`,
  );
  assert.equal(
    state.owners.bottomLeft,
    "rail",
    `${label}: the window's bottom-left corner is not the rail's (${state.owners.bottomLeft})`,
  );
  assert.equal(state.route, "/home", `${label}: the page route changed (${state.route})`);
  assert.ok(
    state.overflow.scrollWidth <= viewport.width &&
      state.overflow.clientWidth <= viewport.width,
    `${label}: the layout opened a horizontal scrollbar (${state.overflow.scrollWidth}px)`,
  );

  assertDoors(label, state, true);
}

/** The exact pre-focus geometry. */
function assertRestored(label: string, before: FocusState, after: FocusState) {
  assert.doesNotMatch(
    classesOf(after),
    /shell--chat-focus/,
    `${label}: the mode class survived the exit (${classesOf(after)})`,
  );
  assert.equal(
    after.shell?.className,
    before.shell?.className,
    `${label}: the shell class list did not come back (${after.shell?.className} vs ${before.shell?.className})`,
  );
  assert.deepEqual(
    after.shell?.box,
    before.shell?.box,
    `${label}: the shell box did not come back`,
  );
  assert.equal(
    after.shell?.gridTemplateColumns,
    before.shell?.gridTemplateColumns,
    `${label}: the grid tracks did not come back (${after.shell?.gridTemplateColumns} vs ${before.shell?.gridTemplateColumns})`,
  );
  assert.deepEqual(after.rail?.box, before.rail?.box, `${label}: the rail did not come back`);
  assert.deepEqual(after.main?.box, before.main?.box, `${label}: the page did not come back`);
  assert.deepEqual(after.chat?.box, before.chat?.box, `${label}: the dock did not come back`);
  assert.equal(
    after.divider.present,
    before.divider.present,
    `${label}: the divider did not come back`,
  );
  assert.deepEqual(
    after.owners,
    before.owners,
    `${label}: the panes are not painted where they started`,
  );
  assert.deepEqual(
    after.bar?.box,
    before.bar?.box,
    `${label}: the action bar card did not come back`,
  );
  assert.deepEqual(
    after.composerBox?.box,
    before.composerBox?.box,
    `${label}: the composer box did not come back`,
  );
  assert.equal(
    after.dockControl.label,
    before.dockControl.label,
    `${label}: the dock control did not turn around`,
  );
  assert.equal(
    after.dockControl.pressed,
    before.dockControl.pressed,
    `${label}: the dock control's pressed state did not clear`,
  );
  assert.equal(
    after.strip?.holdsChatFocus,
    false,
    `${label}: the strip carries a second full-screen door after the round trip`,
  );
  assert.equal(
    after.strip?.hasMainPageControl,
    false,
    `${label}: [data-testid="titlebar-main-page"] returned after the round trip`,
  );
  assert.deepEqual(
    after.strip?.classes,
    before.strip?.classes,
    `${label}: the strip's trailing cluster changed in the round trip`,
  );
  assert.equal(after.route, before.route, `${label}: the route changed`);
}

function assertCollapsedExit(label: string, state: FocusState) {
  assert.match(
    classesOf(state),
    /shell--chat-collapsed/,
    `${label}: the dock collapsed but the shell is not collapsed (${classesOf(state)})`,
  );
  assert.doesNotMatch(
    classesOf(state),
    /shell--chat-focus/,
    `${label}: collapsing the dock left the mode stuck on (${classesOf(state)})`,
  );
  assert.ok(
    state.main !== null &&
      state.main.display !== "none" &&
      state.main.box.width > 0 &&
      state.main.box.height > 0,
    `${label}: the page did not come back (${JSON.stringify(state.main)})`,
  );
  assert.equal(state.chat, null, `${label}: the dock pane is still in the grid`);
  const launcher = state.launcher;
  assert.ok(launcher, `${label}: the floating launcher did not come back`);
  assert.equal(launcher.position, "fixed", `${label}: the launcher is not floating`);
  assert.equal(
    state.dockControl.found,
    false,
    `${label}: the dock's control is still reachable with the dock collapsed`,
  );
  // The strip is still the shipped three while the dock is collapsed: the mode's
  // one door left with the dock, but no second door replaces it up there.
  assertStrip(label, state);
  assert.equal(state.divider.present, false, `${label}: the divider is drawn with no dock`);
}

function assertShortcutKeys(
  label: string,
  keys: FocusState["keys"],
  expected: number,
) {
  assert.ok(Array.isArray(keys), `${label}: the harness logged no keydowns`);
  assert.equal(
    keys.length,
    expected,
    `${label}: the page saw ${keys.length} keydowns, not ${expected} (${JSON.stringify(keys)})`,
  );
  for (const key of keys) {
    assert.equal(
      key.ctrl && key.shift && !key.alt && !key.meta,
      true,
      `${label}: a keydown did not carry exactly Ctrl+Shift (${JSON.stringify(key)})`,
    );
    assert.equal(
      key.key.toLowerCase(),
      "f",
      `${label}: a keydown was not F (${JSON.stringify(key)})`,
    );
    assert.equal(
      key.trusted,
      true,
      `${label}: the keydown was synthetic rather than delivered by the browser (${JSON.stringify(key)})`,
    );
  }
}

function assertPng(file: string, label: string, minBytes = 512) {
  assert.equal(fs.existsSync(file), true, `${label}: the driver wrote no picture at ${file}`);
  const bytes = fs.readFileSync(file);
  assert.ok(
    bytes.length >= minBytes,
    `${label}: the picture is empty (${bytes.length} bytes)`,
  );
  assert.equal(
    bytes.subarray(0, 8).toString("hex"),
    "89504e470d0a1a0a",
    `${label}: the artifact is not a PNG (${file})`,
  );
}

describe("full-screen chat", () => {
  it("takes the workspace from its one door and its shortcut and restores the exact layout", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(
      fs.existsSync(REPORT),
      true,
      "driver wrote no report artifact — a crashed or skipped run is not evidence",
    );

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;

    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);
    assert.ok(report.scenarios.length > 0, "the driver recorded no scenarios");
    for (const scenario of report.scenarios) {
      assert.equal(
        scenario.pass,
        true,
        `scenario "${scenario.name}" failed: ${scenario.failures.join("; ")}`,
      );
    }

    // —— The tokens the contract freezes. ——
    assert.deepEqual(
      report.viewport,
      { width: 1280, height: 900 },
      `the rig did not run at 1280x900 (${JSON.stringify(report.viewport)})`,
    );
    assert.equal(
      report.tokens.titlebarHeight,
      32,
      `the window strip is not the shipped 32px (${report.tokens.titlebarHeight})`,
    );
    assert.equal(
      report.tokens.frame,
      12,
      `the shell frame is not the shipped 12px (${report.tokens.frame})`,
    );
    assert.equal(
      report.tokens.track,
      256,
      `the rail is not the shipped 256px (${report.tokens.track})`,
    );
    assert.equal(
      report.tokens.collapsedTrack,
      56,
      `the collapsed rail is not the shipped 56px (${report.tokens.collapsedTrack})`,
    );
    assert.equal(
      report.tokens.rootFontSize,
      16,
      `the root type size is not 16px, so 56rem is not 896px (${report.tokens.rootFontSize})`,
    );

    // —— The shipped layout, before the mode. ——
    assert.match(
      classesOf(report.initial),
      /shell--chat-right/,
      `the shipped shell is not the trailing-dock arrangement (${classesOf(report.initial)})`,
    );
    assert.equal(
      report.initial.chat?.box.right,
      report.initial.viewport.width,
      "the shipped dock does not reach the window's trailing edge",
    );
    assert.equal(
      report.initial.divider.present,
      true,
      "the shipped layout has no divider between the page and the dock",
    );
    assertDoors("shipped layout", report.initial, false);

    // —— The mode, through its one door, its shortcut and every arrangement. ——
    assertFocused("dock door", report.focusedViaDock, report.initial);
    assertFocused("shortcut", report.shortcutFocused, report.initial);
    assertFocused("from collapsed dock", report.focusFromCollapsed, report.initial);
    assertFocused(
      "rail-collapsed",
      report.railCollapsedFocused,
      report.railCollapsedBase,
    );
    assertFocused("dock-left", report.sideLeftFocused, report.sideLeftBase);

    // The rail-collapsed mode starts at the rail's own thin track.
    assert.equal(
      report.railCollapsedBase.rail?.box.width,
      report.railCollapsedBase.tokens.collapsedTrack,
      "collapsing the rail did not shrink it to its icon column",
    );
    assert.equal(
      report.railCollapsedFocused.chat?.box.left,
      report.railCollapsedBase.tokens.collapsedTrack,
      `the mode's dock does not start at the collapsed rail's trailing edge (${report.railCollapsedFocused.chat?.box.left}px vs ${report.railCollapsedBase.tokens.collapsedTrack}px)`,
    );
    // The mode ignores the dock's side.
    assert.match(
      classesOf(report.sideLeftFocused),
      /shell--chat-left/,
      "the dock-left arrangement lost its own shell class in the mode",
    );
    assert.equal(
      report.sideLeftFocused.chat?.box.left,
      report.sideLeftFocused.rail?.box.right,
      "the dock-left mode does not start at the rail's trailing edge",
    );
    assert.equal(
      report.sideLeftFocused.chat?.box.right,
      report.sideLeftFocused.viewport.width,
      "the dock-left mode does not reach the window's trailing edge",
    );

    // —— Entering the mode from a collapsed dock reopens it: the shortcut is
    // the only door left when the dock's control is not on screen. ——
    assert.ok(
      report.focusFromCollapsed.chat,
      "entering the mode from a collapsed dock left the dock collapsed",
    );
    assert.match(
      classesOf(report.focusFromCollapsed),
      /shell--chat-open/,
      `the reopened dock is not reported open (${classesOf(report.focusFromCollapsed)})`,
    );
    assert.equal(
      report.focusFromCollapsed.launcher,
      null,
      "the launcher survived entering the mode from a collapsed dock",
    );

    // —— Every exit restores the exact pre-focus geometry. ——
    assertRestored("dock door exit", report.initial, report.restoredAfterDock);
    assertRestored("shortcut exit", report.initial, report.shortcutRestored);
    assertRestored(
      "from collapsed exit",
      report.initial,
      report.restoredFromCollapsed,
    );
    assertRestored(
      "rail-collapsed exit",
      report.railCollapsedBase,
      report.railCollapsedRestored,
    );
    assertRestored(
      "dock-left exit",
      report.sideLeftBase,
      report.sideLeftRestored,
    );
    assertRestored("rail restore", report.initial, report.railRestored);
    assertRestored("final", report.initial, report.finalRestored);
    assertDoors("final", report.finalRestored, false);
    // The card at the dock's floor: the row still fits inside its own edge, and
    // the width comes back cleanly when the drag is released.
    assertDoors("narrow dock", report.narrowDock, false);
    assert.ok(
      (report.narrowDock.chat?.box.width ?? Number.POSITIVE_INFINITY) <= 312,
      `the narrow-dock probe did not reach the 300px floor (${JSON.stringify(report.narrowDock.chat?.box)})`,
    );
    assertRestored("narrow restore", report.initial, report.narrowRestored);
    assertDoors("narrow restore", report.narrowRestored, false);

    // —— The rail's page walk: another page's row is a way out of the mode,
    // and the row of the page already in front is not a walk. ——
    assert.match(
      classesOf(report.sameRowWalk),
      /shell--chat-focus/,
      `the row already in front left the mode (${classesOf(report.sameRowWalk)})`,
    );
    assert.equal(
      report.sameRowWalk.route,
      "/home",
      `the row already in front moved the route (${report.sameRowWalk.route})`,
    );
    assert.doesNotMatch(
      classesOf(report.pageWalk),
      /shell--chat-focus/,
      `the mode survived walking to another page (${classesOf(report.pageWalk)})`,
    );
    assert.equal(
      report.pageWalk.route,
      "/data",
      `the page walk did not land on the row's route (${report.pageWalk.route})`,
    );
    assert.equal(
      report.pageWalk.page,
      "data",
      `the walked-to page is not the one painting (${report.pageWalk.page})`,
    );
    assert.equal(
      report.pageWalk.owners.mainArea,
      "main",
      `the walked-to page does not own the workspace (${report.pageWalk.owners.mainArea})`,
    );
    assert.match(
      classesOf(report.pageWalk),
      /shell--chat-open/,
      `the page walk left the dock collapsed (${classesOf(report.pageWalk)})`,
    );
    assertDoors("page walk", report.pageWalk, false);
    assertRestored("page walk back", report.initial, report.pageWalkBack);
    assert.ok(
      report.scenarios.some((scenario) => scenario.name === "page walk: other page"),
      "the report has no page-walk scenario",
    );
    assertPng(
      path.join(ARTIFACTS, "chat-focus-page-walk.png"),
      "the page-walk picture",
    );

    // —— Collapsing the dock while in the mode clears it. ——
    assertCollapsedExit("collapse while focused", report.collapsedFromFocus);

    // —— The shortcut is a real trusted keydown at every press, four times. ——
    assertShortcutKeys("shortcut on", report.shortcutFocused.keys, 1);
    assertShortcutKeys("shortcut off", report.shortcutRestored.keys, 2);
    assertShortcutKeys("from collapsed on", report.focusFromCollapsed.keys, 3);
    assertShortcutKeys(
      "from collapsed off",
      report.restoredFromCollapsed.keys,
      4,
    );

    // —— The artifact: a picture of the shipped full-screen UI. ——
    const focusShots = report.screenshots.filter((file) =>
      /chat-focus\.png$/.test(file),
    );
    assert.equal(
      focusShots.length,
      1,
      `the report does not name the mode's picture (${JSON.stringify(report.screenshots)})`,
    );
    assertPng(FOCUS_SHOT, "the mode's picture", 10_000);
    for (const file of report.screenshots) {
      assertPng(file, "a rig screenshot");
    }
  });
});
