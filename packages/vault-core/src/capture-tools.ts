import { todayLocalIso } from "./map/public.ts";
import type { MapToolDef } from "./map/tools.ts";
import type { Actor } from "./types.ts";
import {
  captureUtterance,
  undoCapture,
  correctCapture,
  isStoredReceiptPath,
} from "./capture.ts";
import { reconcileManualCaptures } from "./finance-reconcile.ts";

/**
 * The capture thread a call belongs to.
 *
 * `threadId` used to be taken from the arguments on trust, defaulting to
 * "companion" — which is also the key the operator's own chat writes, because
 * the companion's actor id is "companion" and the app passes no thread id. A
 * connected agent could therefore undo or correct the operator's last capture,
 * and its own capture moved the operator's undo pointer. A caller may still
 * name its thread, but a hire's key is namespaced by its actor so two actors
 * can never share a slot. The companion and the operator keep the plain key, so
 * every pointer already in capture-threads.json keeps working, and the phone
 * keeps its own `phone:<client>` key.
 */
function captureThreadKey(actor: Actor, raw: unknown): string {
  const named = typeof raw === "string" && raw ? raw : "companion";
  if (actor.type === "user") return named;
  if (actor.id === "companion") return named;
  return `agent:${actor.id}:${named}`;
}

export const CAPTURE_TOOL_DEFS: MapToolDef[] = [
  {
    name: "capture_transaction",
    description:
      "Parse a natural-language description of an expense or income and write an unreconciled entry into the Manual captures inbox (source 'chat', recon_status 'unreconciled'). Writes nothing to finance:transactions and files no Decision; statement import is the only writer into finance:transactions. Requires an unambiguous amount.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "The transaction description, e.g. 'Bought food for R85 today'." },
        threadId: { type: "string", description: "Optional thread id for undo/correct grouping. The companion's default is 'companion'; a connected agent's thread is namespaced by its own agent id, so it can only reach its own captures." },
        today: { type: "string", description: "Optional YYYY-MM-DD date for 'today'. Defaults to local date." },
        source_file: { type: "string", description: "Reference to the original receipt, exactly as the app reported it (`asset:<uuid>`, or a legacy `domains/financial/data/files/<id>/<name>` path). Omit when the row came from stated text with no stored original." },
      },
      required: ["text"],
    },
  },
  {
    name: "undo_capture",
    description: "Undo the most recent capture_transaction in this thread. Deletes the captured row from Manual captures. A second undo in the same thread returns 'Nothing to undo' and deletes nothing.",
    parameters: {
      type: "object",
      properties: {
        threadId: { type: "string", description: "Optional thread id. The companion's default is 'companion'; a connected agent's thread is namespaced by its own agent id." },
      },
    },
  },
  {
    name: "correct_capture",
    description: "Re-parse a corrected description against the same Manual captures row that was last posted in this thread. Updates in place; does not create a second row. If the corrected text is still ambiguous, leaves the existing row unchanged.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "The corrected transaction description." },
        threadId: { type: "string", description: "Optional thread id. The companion's default is 'companion'; a connected agent's thread is namespaced by its own agent id." },
        today: { type: "string", description: "Optional YYYY-MM-DD date for 'today'. Defaults to local date." },
      },
      required: ["text"],
    },
  },
  {
    name: "reconcile_captures",
    description:
      "Walk unreconciled rows in Manual captures and match each one-to-one against imported finance:transactions statement rows on the same date or ±1 day within a small amount tolerance. Updates matched_transaction, matched_amount, recon_status ('matched'), recon_note, and reconciled_on on each matched capture while keeping the original captured amount untouched. Writes nothing to finance:transactions and files no Decision.",
    parameters: {
      type: "object",
      properties: {
        reconciledOn: { type: "string", description: "Optional YYYY-MM-DD date for reconciled_on. Defaults to local today." },
        dateWindowDays: { type: "number", description: "Optional max day offset (non-negative integer, default 1)." },
        amountTolerance: { type: "number", description: "Optional absolute amount tolerance override (non-negative number)." },
      },
    },
  },
];

export async function executeCaptureTool(
  root: string,
  actor: Actor,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case "capture_transaction": {
      const text = typeof args.text === "string" ? args.text : "";
      const threadId = captureThreadKey(actor, args.threadId);
      const today = typeof args.today === "string" && args.today ? args.today : todayLocalIso();
      // The argument is the one place an agent could point a row at an original
      // that is not there, so it is checked here and refused by name.
      const sourceFile = typeof args.source_file === "string" && args.source_file
        ? args.source_file
        : null;
      if (sourceFile !== null && !(await isStoredReceiptPath(root, sourceFile))) {
        return {
          error: {
            code: "MALFORMED",
            message: "source_file must name a stored receipt",
          },
        };
      }
      const result = await captureUtterance(root, {
        text,
        today,
        loggedOn: today,
        threadId,
        actor,
        source: "chat",
        sourceFile,
      });
      return result.ok ? result.value : { error: { code: "FAILED", message: result.error } };
    }
    case "undo_capture": {
      const threadId = captureThreadKey(actor, args.threadId);
      const result = await undoCapture(root, { threadId, actor });
      return result.ok ? result.value : { error: { code: "FAILED", message: result.error } };
    }
    case "correct_capture": {
      const text = typeof args.text === "string" ? args.text : "";
      const threadId = captureThreadKey(actor, args.threadId);
      const today = typeof args.today === "string" && args.today ? args.today : todayLocalIso();
      const result = await correctCapture(root, { text, today, threadId, actor });
      return result.ok ? result.value : { error: { code: "FAILED", message: result.error } };
    }
    case "reconcile_captures": {
      const reconciledOn =
        typeof args.reconciledOn === "string" && args.reconciledOn
          ? args.reconciledOn
          : undefined;
      const dateWindowDays =
        typeof args.dateWindowDays === "number" && Number.isInteger(args.dateWindowDays) && args.dateWindowDays >= 0
          ? args.dateWindowDays
          : undefined;
      const amountTolerance =
        typeof args.amountTolerance === "number" && Number.isFinite(args.amountTolerance) && args.amountTolerance >= 0
          ? args.amountTolerance
          : undefined;
      const result = await reconcileManualCaptures(root, {
        ...(reconciledOn !== undefined ? { reconciledOn } : {}),
        ...(dateWindowDays !== undefined ? { dateWindowDays } : {}),
        ...(amountTolerance !== undefined ? { amountTolerance } : {}),
        actor,
      });
      return result.ok ? result.value : { error: { code: "FAILED", message: result.error } };
    }
    default:
      return { error: { code: "MALFORMED", message: "Unknown capture tool" } };
  }
}
