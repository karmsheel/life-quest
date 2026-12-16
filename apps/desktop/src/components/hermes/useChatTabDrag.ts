import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

/**
 * Drag-to-reorder for the dock's tab strip.
 *
 * The browser's own tab choreography: press a tab, move past a small threshold,
 * and the tab swaps places with its neighbour under the pointer as the pointer
 * crosses each tab's midpoint. Release commits the new order; a press that never
 * moves is still a plain click and activates the tab.
 *
 * Pinned tabs and unpinned tabs keep their bands: a dragged pin can move among
 * the pins but not into the unpinned band, and a dragged unpinned tab can move
 * among the unpinned tabs but cannot be dropped above a pin. That matches a
 * browser's pinned strip and keeps the store's rule — pins lead the strip —
 * true whichever way the operator drags.
 */
type Options = {
  /** The strip's tabs in drawn order: pinned first, then open unpinned tabs. */
  orderedIds: readonly string[];
  /** The ids in `orderedIds` that are pinned chats. */
  pinnedIds: readonly string[];
  stripRef: RefObject<HTMLDivElement | null>;
  /** Commit a dragged order to the store. */
  onReorder: (orderedIds: string[]) => void;
};

export type ChatTabDrag = {
  /** The strip's order while drawing: the drag preview, else `orderedIds`. */
  order: readonly string[];
  /** The tab currently lifted by a drag, or null. */
  draggingId: string | null;
  onTabPointerDown: (
    event: ReactPointerEvent<HTMLDivElement>,
    id: string,
  ) => void;
  /**
   * Whether a click landing now is the tail of a drag and must be swallowed
   * rather than activating a tab. Resets itself on the answer.
   */
  consumeClick: () => boolean;
};

type Gesture = {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
  /** The drawn order when the press began, for the no-op comparison. */
  initialOrder: string[];
  /** The latest previewed order. */
  finalOrder: string[];
  /** Which bands the dragged tab belongs to, snapshotted at the press. */
  pinned: Set<string>;
  captureEl: HTMLDivElement;
  detach: () => void;
};

const DRAG_THRESHOLD = 5;
const EDGE_SCROLL = 28;

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function movedOrder(
  strip: HTMLDivElement,
  order: readonly string[],
  draggedId: string,
  pointerX: number,
  pinned: ReadonlySet<string>,
): string[] {
  const others = order.filter((id) => id !== draggedId);
  const boxes = new Map<string, DOMRect>();
  for (const element of Array.from(
    strip.querySelectorAll<HTMLElement>("[data-tab-id]"),
  )) {
    const id = element.dataset.tabId;
    if (id) boxes.set(id, element.getBoundingClientRect());
  }
  let insertAt = others.length;
  for (let index = 0; index < others.length; index += 1) {
    const rect = boxes.get(others[index]);
    if (!rect) continue;
    if (pointerX < rect.left + rect.width / 2) {
      insertAt = index;
      break;
    }
  }
  const pinnedCount = order.filter((id) => pinned.has(id)).length;
  if (pinned.has(draggedId)) {
    // Pins stay in front: after the last remaining pin at most.
    insertAt = Math.min(insertAt, Math.max(0, pinnedCount - 1));
  } else {
    // An unpinned tab never jumps above the pinned band.
    insertAt = Math.max(insertAt, pinnedCount);
  }
  return [
    ...others.slice(0, insertAt),
    draggedId,
    ...others.slice(insertAt),
  ];
}

export function useChatTabDrag({
  orderedIds,
  pinnedIds,
  stripRef,
  onReorder,
}: Options): ChatTabDrag {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [previewOrder, setPreviewOrder] = useState<string[] | null>(null);

  const orderedIdsRef = useRef(orderedIds);
  orderedIdsRef.current = orderedIds;
  const pinnedIdsRef = useRef(pinnedIds);
  pinnedIdsRef.current = pinnedIds;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const gestureRef = useRef<Gesture | null>(null);
  const suppressClickRef = useRef(false);

  const consumeClick = useCallback((): boolean => {
    if (!suppressClickRef.current) return false;
    suppressClickRef.current = false;
    return true;
  }, []);

  const onTabPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, id: string) => {
      if (event.button !== 0) return;
      if (gestureRef.current) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(".chat-panel__tab-close")
      ) {
        return;
      }
      const strip = stripRef.current;
      if (!strip) return;
      const initialOrder = [...orderedIdsRef.current];
      if (!initialOrder.includes(id)) return;

      const gesture: Gesture = {
        id,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        initialOrder,
        finalOrder: initialOrder,
        pinned: new Set(pinnedIdsRef.current),
        captureEl: event.currentTarget,
        detach: () => {},
      };
      let finished = false;

      const onMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== gesture.pointerId) return;
        if (!gesture.active) {
          const dx = moveEvent.clientX - gesture.startX;
          const dy = moveEvent.clientY - gesture.startY;
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          gesture.active = true;
          try {
            gesture.captureEl.setPointerCapture(gesture.pointerId);
          } catch {
            // Pointer capture is a nicety: window listeners still finish the drag.
          }
          setDraggingId(gesture.id);
          setPreviewOrder(gesture.initialOrder);
        }
        if (moveEvent.cancelable) moveEvent.preventDefault();

        // Walk the strip when the pointer reaches its edge, the browser habit for
        // a band with more tabs than fit.
        const port = strip.getBoundingClientRect();
        if (moveEvent.clientX < port.left + EDGE_SCROLL) {
          strip.scrollLeft -= Math.max(
            2,
            (port.left + EDGE_SCROLL - moveEvent.clientX) / 2,
          );
        } else if (moveEvent.clientX > port.right - EDGE_SCROLL) {
          strip.scrollLeft += Math.max(
            2,
            (moveEvent.clientX - (port.right - EDGE_SCROLL)) / 2,
          );
        }

        const next = movedOrder(
          strip,
          gesture.finalOrder,
          gesture.id,
          moveEvent.clientX,
          gesture.pinned,
        );
        if (sameOrder(next, gesture.finalOrder)) return;
        gesture.finalOrder = next;
        setPreviewOrder(next);
      };

      const finish = (commit: boolean) => {
        if (finished) return;
        finished = true;
        gesture.detach();
        try {
          if (gesture.captureEl.hasPointerCapture(gesture.pointerId)) {
            gesture.captureEl.releasePointerCapture(gesture.pointerId);
          }
        } catch {
          // Capture already gone with the element.
        }
        gestureRef.current = null;
        if (!gesture.active) return;
        if (commit && !sameOrder(gesture.finalOrder, gesture.initialOrder)) {
          onReorderRef.current(gesture.finalOrder);
        }
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        setDraggingId(null);
        setPreviewOrder(null);
      };

      const onUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== gesture.pointerId) return;
        finish(true);
      };
      const onCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== gesture.pointerId) return;
        finish(false);
      };
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== "Escape") return;
        keyEvent.preventDefault();
        finish(false);
      };

      gesture.detach = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
      };
      gestureRef.current = gesture;
      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown);
    },
    [stripRef],
  );

  useEffect(
    () => () => {
      const gesture = gestureRef.current;
      gestureRef.current = null;
      gesture?.detach();
    },
    [],
  );

  return {
    order: previewOrder ?? orderedIds,
    draggingId,
    onTabPointerDown,
    consumeClick,
  };
}
