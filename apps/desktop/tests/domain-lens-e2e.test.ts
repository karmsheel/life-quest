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
const REPORT = path.join(desktopRoot, "e2e/artifacts/domain-lens.json");
const STRIP = path.join(desktopRoot, "e2e/artifacts/domain-lens-strip.png");
const PAGE = path.join(desktopRoot, "e2e/artifacts/domain-lens.png");
const DOCK = path.join(desktopRoot, "e2e/artifacts/domain-lens-dock.png");
const FOCUS = path.join(desktopRoot, "e2e/artifacts/domain-lens-focus.png");
const SELECTED = path.join(
  desktopRoot,
  "e2e/artifacts/domain-lens-selected.png",
);
const COLLAPSED = path.join(
  desktopRoot,
  "e2e/artifacts/domain-lens-rail-collapsed.png",
);

/** The lens rig needs the Vite dev server. With the server down it skips. */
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
      [path.join(desktopRoot, "e2e/domain-lens.electron.mjs")],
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

describe("area lens (titlebar)", () => {
  it("shows every area name, divides the row, and lifts LIFE over the page edge", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(STRIP, { force: true });
    fs.rmSync(PAGE, { force: true });
    fs.rmSync(DOCK, { force: true });
    fs.rmSync(FOCUS, { force: true });
    fs.rmSync(SELECTED, { force: true });
    fs.rmSync(COLLAPSED, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      failures: string[];
      pass: boolean;
      domains: string[];
      many: LensSample;
      selected: LensSample;
      narrow: LensSample;
      narrowLeft: LensSample;
      focus: LensSample;
      collapsed: LensSample;
      three: LensSample;
    };

    // The driver's own claims first, so a failure names the geometry it broke
    // rather than surfacing as a missing field in the second pass.
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    assert.deepEqual(report.domains, [
      "Health",
      "Intellectual",
      "Finance",
      "Business",
      "Relationships",
      "Spiritual",
      "Career",
    ]);

    // 20f restated: Life plus every live area, in the split the component draws.
    const many = report.many;
    assert.deepEqual(
      many.options.map((o) => o.text),
      ["Health", "Intellectual", "Finance", "Business", "LIFE", "Relationships", "Spiritual", "Career"],
    );
    for (const option of many.options) {
      if (!option.name || option.isLife) continue;
      assert.ok(
        option.name.scrollWidth <= option.name.clientWidth + 1,
        `"${option.text}" is clipped: ${option.name.scrollWidth}px of text in ${option.name.clientWidth}px`,
      );
    }

    // The seams: one per neighbouring pair of areas, none before a side's first
    // area and none beside LIFE.
    const dividers = many.options.filter((o) => o.divider?.content === '""');
    assert.equal(
      dividers.length,
      5,
      `five seams expected between seven areas, saw ${dividers.length}`,
    );
    assert.ok(
      many.options
        .filter((o) => !o.inSide)
        .every((o) => o.divider?.content !== '""'),
      "a divider was drawn beside LIFE",
    );
    for (const option of dividers) {
      assert.equal(
        option.divider?.width,
        "1px",
        `the divider before ${option.text} is ${option.divider?.width}, not a hairline`,
      );
      assert.notEqual(
        option.divider?.backgroundColor,
        "rgba(0, 0, 0, 0)",
        `the divider before ${option.text} paints no ink`,
      );
    }

    // The raised mark: 39px (1.5× the old 26px), round, with room for the word,
    // starting on the band's top edge and hanging over the page's.
    assert.ok(many.life, "the lens rendered no LIFE mark");
    assert.equal(many.life.height, "39px");
    assert.equal(many.life.width, "39px");
    assert.equal(many.life.borderRadius, "999px");
    assert.ok(
      many.life.box.bottom - many.lens.bottom >= 5,
      `LIFE ends ${many.life.box.bottom - many.lens.bottom}px past the strip; it must hang over the page`,
    );
    assert.ok(
      many.life.box.bottom - many.lens.bottom <= 12,
      `LIFE hangs ${many.life.box.bottom - many.lens.bottom}px over the page, too far for "a bit"`,
    );
    assert.ok(
      many.life.box.top >= many.lens.top,
      `LIFE starts at ${many.life.box.top}px, above the strip's ${many.lens.top}px top`,
    );
    assert.ok(many.life.name, "the LIFE mark lost its word");
    assert.ok(
      many.life.box.width - many.life.name.box.width >= 10,
      `the ring is only ${many.life.box.width - many.life.name.box.width}px wider than the word`,
    );

    // The strip did not spend the rail's or the controls' room to make that fit.
    assert.ok(
      many.lens.left >= many.rail.right &&
        many.lens.right <= many.trailing.left,
      `lens ${many.lens.left}..${many.lens.right}, rail ends ${many.rail.right}, controls start ${many.trailing.left}`,
    );

    // The pill is the control's fill, not a page-ink tab around it: it fills the
    // lens box with no side padding, sits flush with the strip, and only its
    // bottom corners are rounded.
    assert.ok(many.tabs, "the lens rendered no pill");
    assert.deepEqual(
      {
        left: many.tabs.box.left,
        right: many.tabs.box.right,
        top: many.tabs.box.top,
        bottom: many.tabs.box.bottom,
      },
      {
        left: many.lens.left,
        right: many.lens.right,
        top: many.lens.top,
        bottom: many.lens.bottom,
      },
      `the pill ${JSON.stringify(many.tabs.box)} does not fill the lens ${JSON.stringify(many.lens)}`,
    );
    assert.deepEqual(
      {
        topLeft: many.tabs.borderTopLeftRadius,
        topRight: many.tabs.borderTopRightRadius,
        bottomLeft: many.tabs.borderBottomLeftRadius,
        bottomRight: many.tabs.borderBottomRightRadius,
      },
      {
        topLeft: "0px",
        topRight: "0px",
        bottomLeft: "8px",
        bottomRight: "8px",
      },
      "the pill's corner shape is not square-top / rounded-bottom",
    );
    assert.notEqual(
      many.tabs.background,
      "rgba(0, 0, 0, 0)",
      "the pill's fill vanished when the page-ink frame was removed",
    );
    assert.equal(
      many.lensFillets?.before.display,
      "none",
      "the page-ink leading flare survived the pill",
    );
    assert.equal(
      many.lensFillets?.after.display,
      "none",
      "the page-ink trailing flare survived the pill",
    );

    // The picture the operator can open: the strip is the proof of the three
    // claims above; the page shot proves the mark really overlaps the page.
    assert.equal(fs.existsSync(STRIP), true, "driver wrote no strip picture");
    assert.equal(fs.existsSync(PAGE), true, "driver wrote no page picture");
    assert.equal(
      fs.existsSync(DOCK),
      true,
      "driver wrote no dock-overhang picture",
    );
    assert.equal(
      fs.existsSync(FOCUS),
      true,
      "driver wrote no full-screen dock picture",
    );
    assert.equal(
      fs.existsSync(COLLAPSED),
      true,
      "driver wrote no thin-rail picture",
    );
    assert.equal(
      fs.existsSync(SELECTED),
      true,
      "driver wrote no area-lens picture",
    );

    // The tab sits in the middle of the empty room, not on the window's centre
    // line: the rail (256px) and the control cluster (132px) are different
    // widths, so equal *tracks* would leave a smaller gap on the rail side. The
    // five-track strip splits the free room equally instead.
    const balanced = (label: string, sample: LensSample) => {
      assert.ok(sample.gaps, `${label}: the rig read no gaps`);
      assert.ok(
        Math.abs(sample.gaps.left - sample.gaps.right) <= 1,
        `${label}: left gap ${sample.gaps.left}px vs right gap ${sample.gaps.right}px`,
      );
    };
    balanced("wide strip", report.many);
    balanced("narrow strip", report.narrow);
    balanced("swapped dock", report.narrowLeft);
    balanced("full-screen", report.focus);
    balanced("thin rail", report.collapsed);
    // A shorter picker re-splits the same free room rather than leaving the tab
    // pinned: the three-area lens is 293px wide and its gaps grow to ~300px.
    balanced("fewer areas", report.three);
    assert.notEqual(
      report.three.gaps?.left,
      report.many.gaps?.left,
      "the tab did not follow the picker's shorter length",
    );
    // The thin rail frees the icon column and the tab re-centres in the wider
    // room; the gap may not stay frozen at the wide rail's numbers.
    assert.notEqual(
      report.collapsed.gaps?.left,
      report.many.gaps?.left,
      "the tab did not move when the rail collapsed",
    );

    // The narrow fallback: words may ellipsize, but the lens and its raised mark
    // stay inside the two floors.
    assert.ok(
      report.narrow.lens.left >= report.narrow.rail.right &&
        report.narrow.lens.right <= report.narrow.trailing.left,
      "the narrow lens pushed into the rail or the trailing controls",
    );
    assert.equal(report.narrow.life.height, "39px");
    assert.ok(
      report.narrow.life.box.bottom > report.narrow.lens.bottom + 4,
      "the narrow strip clipped the LIFE mark back inside the band",
    );

    // The dock swapped to the leading edge is the pane that stands under the
    // strip's centre, so its top border is the one surface the raised mark's
    // overhang can meet. The mark must own that point: if the dock paints over
    // it the circle reads as sliced, which is the report this rig now guards.
    assert.equal(
      report.narrowLeft.lifeBottomHit?.dockCoversPoint,
      true,
      "the rig never put the dock under the mark's overhang",
    );
    assert.equal(
      report.narrowLeft.lifeBottomHit?.insideLife,
      true,
      `the dock paints over the LIFE mark: ${JSON.stringify(report.narrowLeft.lifeBottomHit)}`,
    );

    // Full-screen chat at a normal width is the same meeting with the ellipsis
    // gone: every name whole, and the mark still owning its overhang.
    for (const option of report.focus.options) {
      if (!option.name || option.isLife) continue;
      assert.ok(
        option.name.scrollWidth <= option.name.clientWidth + 1,
        `"${option.text}" is clipped in the full-screen lens`,
      );
    }
    assert.equal(
      report.focus.lifeBottomHit?.dockCoversPoint,
      true,
      "the rig never put the full-screen dock under the mark's overhang",
    );
    assert.equal(
      report.focus.lifeBottomHit?.insideLife,
      true,
      `the full-screen dock paints over the LIFE mark: ${JSON.stringify(report.focus.lifeBottomHit)}`,
    );

    // The mark is a control on every lens: selecting an area must not turn the
    // centre back into a word in a gap.
    assert.ok(report.selected.life, "the selected lens lost the LIFE mark");
    assert.equal(report.selected.life.checked, false);
    assert.notEqual(
      report.selected.life.borderColor,
      "rgba(0, 0, 0, 0)",
      "the LIFE ring disappeared when an area became the active lens",
    );
    assert.ok(
      report.selected.options.some((o) => o.text === "Health" && o.checked),
      "the rig never selected Health",
    );
    // The mark is solid, not a window onto the panes behind it. It is taller
    // than the strip, so an unfilled circle shows the strip above the seam and
    // the page below it — the see-through ring the operator reported.
    assert.notEqual(
      report.selected.life.background,
      "rgba(0, 0, 0, 0)",
      "the LIFE mark is unfilled, so the page shows through the circle",
    );
    assert.equal(
      report.selected.life.background,
      report.selected.titlebarBackground,
      `the LIFE mark is filled ${report.selected.life.background}, not the strip's ink ${report.selected.titlebarBackground}`,
    );

    // And the three-area vault the old shell rig seeds.
    for (const option of report.three.options) {
      if (!option.name || option.isLife) continue;
      assert.ok(
        option.name.scrollWidth <= option.name.clientWidth + 1,
        `"${option.text}" is clipped in the three-area lens`,
      );
    }
  });
});

type LensSample = {
  lens: { left: number; top: number; right: number; bottom: number };
  rail: { right: number };
  trailing: { left: number };
  tabs: {
    box: { left: number; top: number; right: number; bottom: number };
    borderTopLeftRadius: string;
    borderTopRightRadius: string;
    borderBottomLeftRadius: string;
    borderBottomRightRadius: string;
    background: string;
  } | null;
  lensFillets: {
    before: { display: string; content: string };
    after: { display: string; content: string };
  } | null;
  life: {
    box: { top: number; bottom: number; width: number; height: number };
    name: { box: { width: number } } | null;
    height: string;
    width: string;
    borderRadius: string;
    background: string;
    borderColor: string;
    checked: boolean;
  } | null;
  titlebarBackground: string;
  lifeBottomHit: {
    x: number;
    y: number;
    insideLife: boolean;
    hitTag: string | null;
    hitClass: string;
    dockCoversPoint: boolean;
  } | null;
  gaps: {
    place: string;
    left: number;
    right: number;
  } | null;
  options: Array<{
    text: string;
    isLife: boolean;
    inSide: boolean;
    checked: boolean;
    name: {
      scrollWidth: number;
      clientWidth: number;
    } | null;
    divider: { content: string; width: string; backgroundColor: string } | null;
  }>;
};
