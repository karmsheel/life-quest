import type { DoctrineRevision } from "./types.ts";

export type BlameOriginKind = "created" | "edited" | "initial";

export type BlamedBlock = {
  index: number;
  markdown: string;
  revision: DoctrineRevision | null;
  revisionNumber: number | null;
  previousMarkdown: string | null;
  originKind: BlameOriginKind;
};

export type ProseDiffSegment = {
  type: "same" | "added" | "removed";
  text: string;
};

export type ProseDiffBlock =
  | { type: "same"; markdown: string }
  | { type: "added"; markdown: string }
  | { type: "removed"; markdown: string }
  | {
      type: "modified";
      previousMarkdown: string;
      markdown: string;
      segments: ProseDiffSegment[];
    };

export type ProseDiffResult = {
  blocks: ProseDiffBlock[];
  addedCount: number;
  removedCount: number;
};

/**
 * Split markdown prose into top-level logical blocks (paragraphs, headings,
 * lists, blockquotes, fenced code blocks) separated by blank lines.
 */
export function splitMarkdownBlocks(markdown: string): string[] {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  let fenceMarker = "";

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fenceMatch[1]![0]!;
      } else if (trimmed.startsWith(fenceMarker.repeat(3))) {
        inFence = false;
        fenceMarker = "";
      }
      current.push(line);
      continue;
    }

    if (!inFence && trimmed === "") {
      if (current.length > 0) {
        blocks.push(current.join("\n").trimEnd());
        current = [];
      }
      continue;
    }
    current.push(line);
  }

  if (current.length > 0) {
    blocks.push(current.join("\n").trimEnd());
  }

  return blocks.filter((b) => b.length > 0);
}

function normalizeForMatch(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function wordSet(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
  return new Set(words);
}

function similarity(a: string, b: string): number {
  const setA = wordSet(a);
  const setB = wordSet(b);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;
  let common = 0;
  for (const w of setA) {
    if (setB.has(w)) common += 1;
  }
  const union = setA.size + setB.size - common;
  return union > 0 ? common / union : 0;
}

type BlockAnchor = { prevIdx: number; nextIdx: number };

/** Exact LCS anchors between two lists of blocks (normalised whitespace). */
function exactAnchors(prev: string[], next: string[]): BlockAnchor[] {
  const m = prev.length;
  const n = next.length;
  if (m === 0 || n === 0) return [];
  const pNorm = prev.map(normalizeForMatch);
  const nNorm = next.map(normalizeForMatch);

  if (m * n > 25_000) {
    // Fast greedy match for unusually huge documents
    const used = new Set<number>();
    const anchors: BlockAnchor[] = [];
    let lastNext = -1;
    for (let i = 0; i < m; i += 1) {
      for (let j = lastNext + 1; j < n; j += 1) {
        if (!used.has(j) && pNorm[i] === nNorm[j]) {
          anchors.push({ prevIdx: i, nextIdx: j });
          used.add(j);
          lastNext = j;
          break;
        }
      }
    }
    return anchors;
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i]![j] =
        pNorm[i] === nNorm[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const anchors: BlockAnchor[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (pNorm[i] === nNorm[j]) {
      anchors.push({ prevIdx: i, nextIdx: j });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return anchors;
}

/**
 * Pair unmatched blocks inside a gap between two exact anchors so an in-place
 * paragraph rewrite is recognized as an edit rather than unrelated delete+add.
 */
function pairGapBlocks(
  prevSlice: string[],
  nextSlice: string[],
): Map<number, number> {
  // Returns map of nextLocalIdx -> prevLocalIdx
  const paired = new Map<number, number>();
  if (prevSlice.length === 0 || nextSlice.length === 0) return paired;

  // Single block replaced by single block in the exact same slot is always an edit.
  if (prevSlice.length === 1 && nextSlice.length === 1) {
    paired.set(0, 0);
    return paired;
  }

  const usedPrev = new Set<number>();
  for (let j = 0; j < nextSlice.length; j += 1) {
    let bestIdx = -1;
    let bestScore = 0.22;
    for (let i = 0; i < prevSlice.length; i += 1) {
      if (usedPrev.has(i)) continue;
      const score = similarity(prevSlice[i]!, nextSlice[j]!);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) {
      paired.set(j, bestIdx);
      usedPrev.add(bestIdx);
    }
  }
  return paired;
}

type InternalAttr = {
  revision: DoctrineRevision | null;
  revisionNumber: number | null;
  previousMarkdown: string | null;
  originKind: BlameOriginKind;
};

/**
 * Compute paragraph-level git-blame attribution for a doctrine document.
 *
 * `revisions` may be passed in either order (newest-first as returned by
 * `listDoctrineRevisions`, or oldest-first); this function sorts them
 * chronologically and replays block evolution v1 -> vN so every paragraph in
 * `currentBody` knows which revision last wrote or edited it, and what text it
 * replaced.
 */
export function computeDoctrineBlame(
  currentBody: string,
  revisions: readonly DoctrineRevision[],
): BlamedBlock[] {
  const liveBlocks = splitMarkdownBlocks(currentBody);
  if (liveBlocks.length === 0) return [];

  if (revisions.length === 0) {
    return liveBlocks.map((markdown, index) => ({
      index,
      markdown,
      revision: null,
      revisionNumber: null,
      previousMarkdown: null,
      originKind: "initial",
    }));
  }

  // `listDoctrineRevisions` returns newest-first; reverse to replay oldest-first.
  const chronological = [...revisions].reverse();
  // Ensure monotonic chronological order when timestamps are valid and distinct.
  chronological.sort((a, b) => {
    const ta = Date.parse(a.savedAt);
    const tb = Date.parse(b.savedAt);
    if (Number.isNaN(ta) || Number.isNaN(tb) || ta === tb) return 0;
    return ta - tb;
  });

  // Seed baseline blocks from the very first revision's `previousBodyMarkdown`.
  let stateBlocks = splitMarkdownBlocks(chronological[0]!.previousBodyMarkdown);
  let stateAttrs: InternalAttr[] = stateBlocks.map(() => ({
    revision: null,
    revisionNumber: null,
    previousMarkdown: null,
    originKind: "initial",
  }));

  for (let revIdx = 0; revIdx < chronological.length; revIdx += 1) {
    const rev = chronological[revIdx]!;
    const revNum = revIdx + 1;
    const nextBlocks = splitMarkdownBlocks(rev.bodyMarkdown);
    const anchors = exactAnchors(stateBlocks, nextBlocks);
    const nextAttrs: InternalAttr[] = new Array(nextBlocks.length);

    let prevCursor = 0;
    let nextCursor = 0;
    const sentinelAnchors = [
      ...anchors,
      { prevIdx: stateBlocks.length, nextIdx: nextBlocks.length },
    ];

    for (const anchor of sentinelAnchors) {
      const prevSlice = stateBlocks.slice(prevCursor, anchor.prevIdx);
      const nextSlice = nextBlocks.slice(nextCursor, anchor.nextIdx);
      const pairs = pairGapBlocks(prevSlice, nextSlice);

      for (let j = 0; j < nextSlice.length; j += 1) {
        const matchedPrevLocal = pairs.get(j);
        if (matchedPrevLocal !== undefined) {
          nextAttrs[nextCursor + j] = {
            revision: rev,
            revisionNumber: revNum,
            previousMarkdown: prevSlice[matchedPrevLocal]!,
            originKind: "edited",
          };
        } else {
          nextAttrs[nextCursor + j] = {
            revision: rev,
            revisionNumber: revNum,
            previousMarkdown: null,
            originKind: "created",
          };
        }
      }

      if (anchor.prevIdx < stateBlocks.length && anchor.nextIdx < nextBlocks.length) {
        nextAttrs[anchor.nextIdx] = stateAttrs[anchor.prevIdx]!;
      }

      prevCursor = anchor.prevIdx + 1;
      nextCursor = anchor.nextIdx + 1;
    }

    stateBlocks = nextBlocks;
    stateAttrs = nextAttrs;
  }

  // Reconcile latest revision state against liveBody (in case of unsaved edits
  // or external filesystem edits since the last recorded revision).
  const finalAnchors = exactAnchors(stateBlocks, liveBlocks);
  const result: BlamedBlock[] = new Array(liveBlocks.length);
  let prevCursor = 0;
  let nextCursor = 0;
  const sentinels = [
    ...finalAnchors,
    { prevIdx: stateBlocks.length, nextIdx: liveBlocks.length },
  ];

  for (const anchor of sentinels) {
    const prevSlice = stateBlocks.slice(prevCursor, anchor.prevIdx);
    const nextSlice = liveBlocks.slice(nextCursor, anchor.nextIdx);
    const pairs = pairGapBlocks(prevSlice, nextSlice);

    for (let j = 0; j < nextSlice.length; j += 1) {
      const matchedPrev = pairs.get(j);
      const idx = nextCursor + j;
      if (matchedPrev !== undefined) {
        const inherited = stateAttrs[prevCursor + matchedPrev]!;
        result[idx] = {
          index: idx,
          markdown: liveBlocks[idx]!,
          revision: inherited.revision,
          revisionNumber: inherited.revisionNumber,
          previousMarkdown: prevSlice[matchedPrev]!,
          originKind: inherited.originKind,
        };
      } else {
        result[idx] = {
          index: idx,
          markdown: liveBlocks[idx]!,
          revision: null,
          revisionNumber: null,
          previousMarkdown: null,
          originKind: "initial",
        };
      }
    }

    if (anchor.prevIdx < stateBlocks.length && anchor.nextIdx < liveBlocks.length) {
      const attr = stateAttrs[anchor.prevIdx]!;
      result[anchor.nextIdx] = {
        index: anchor.nextIdx,
        markdown: liveBlocks[anchor.nextIdx]!,
        revision: attr.revision,
        revisionNumber: attr.revisionNumber,
        previousMarkdown: attr.previousMarkdown,
        originKind: attr.originKind,
      };
    }

    prevCursor = anchor.prevIdx + 1;
    nextCursor = anchor.nextIdx + 1;
  }

  return result;
}

/** Tokenize text into words and whitespace/punctuation runs for inline prose diff. */
function tokenizeWords(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

function mergeSegments(segments: ProseDiffSegment[]): ProseDiffSegment[] {
  const out: ProseDiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      out.push({ type: seg.type, text: seg.text });
    }
  }
  return out;
}

export function diffProseInline(
  previous: string,
  next: string,
): ProseDiffSegment[] {
  // If two paragraphs were completely rewritten with almost no shared words,
  // interleaving unrelated tokens on matching spaces reads like word salad.
  // Show a clean removal followed by the replacement instead.
  if (similarity(previous, next) < 0.25) {
    return mergeSegments([
      { type: "removed", text: previous },
      { type: "same", text: " " },
      { type: "added", text: next },
    ]);
  }

  const a = tokenizeWords(previous);
  const b = tokenizeWords(next);

  if (a.length * b.length > 160_000) {
    return mergeSegments([
      { type: "removed", text: previous },
      { type: "added", text: next },
    ]);
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i]![j] =
        a[i] === b[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const raw: ProseDiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: "same", text: a[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      raw.push({ type: "removed", text: a[i]! });
      i += 1;
    } else {
      raw.push({ type: "added", text: b[j]! });
      j += 1;
    }
  }
  while (i < m) raw.push({ type: "removed", text: a[i++]! });
  while (j < n) raw.push({ type: "added", text: b[j++]! });

  return mergeSegments(raw);
}

/**
 * Compute block- and inline-word-level prose diff between two snapshots of a
 * doctrine document, for tracked-changes reading mode.
 */
export function computeProseDiff(
  previousBody: string,
  nextBody: string,
): ProseDiffResult {
  const prevBlocks = splitMarkdownBlocks(previousBody);
  const nextBlocks = splitMarkdownBlocks(nextBody);
  const anchors = exactAnchors(prevBlocks, nextBlocks);
  const blocks: ProseDiffBlock[] = [];
  let addedCount = 0;
  let removedCount = 0;

  let prevCursor = 0;
  let nextCursor = 0;
  const sentinels = [
    ...anchors,
    { prevIdx: prevBlocks.length, nextIdx: nextBlocks.length },
  ];

  for (const anchor of sentinels) {
    const prevSlice = prevBlocks.slice(prevCursor, anchor.prevIdx);
    const nextSlice = nextBlocks.slice(nextCursor, anchor.nextIdx);
    const pairs = pairGapBlocks(prevSlice, nextSlice);
    const matchedPrevSet = new Set(pairs.values());

    // Emit unmatched removed blocks from this gap first.
    for (let i = 0; i < prevSlice.length; i += 1) {
      if (!matchedPrevSet.has(i)) {
        blocks.push({ type: "removed", markdown: prevSlice[i]! });
        removedCount += 1;
      }
    }

    // Emit paired modified blocks and newly added blocks in order.
    for (let j = 0; j < nextSlice.length; j += 1) {
      const matchedPrev = pairs.get(j);
      if (matchedPrev !== undefined) {
        const segments = diffProseInline(prevSlice[matchedPrev]!, nextSlice[j]!);
        for (const seg of segments) {
          if (seg.type === "added" && seg.text.trim()) addedCount += 1;
          if (seg.type === "removed" && seg.text.trim()) removedCount += 1;
        }
        blocks.push({
          type: "modified",
          previousMarkdown: prevSlice[matchedPrev]!,
          markdown: nextSlice[j]!,
          segments,
        });
      } else {
        blocks.push({ type: "added", markdown: nextSlice[j]! });
        addedCount += 1;
      }
    }

    if (anchor.prevIdx < prevBlocks.length && anchor.nextIdx < nextBlocks.length) {
      blocks.push({ type: "same", markdown: nextBlocks[anchor.nextIdx]! });
    }

    prevCursor = anchor.prevIdx + 1;
    nextCursor = anchor.nextIdx + 1;
  }

  return { blocks, addedCount, removedCount };
}
