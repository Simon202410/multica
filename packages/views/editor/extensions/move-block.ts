import { Extension, type Editor } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode, type Slice } from "@tiptap/pm/model";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

const INNER_MOVABLE_PARENTS = new Set([
  "bulletList",
  "orderedList",
  "taskList",
  "callout",
  "toggleContent",
]);

interface MovableBlock {
  parentDepth: number;
  index: number;
  pos: number;
}

function findMovableBlock(editor: Editor, direction: -1 | 1): MovableBlock | null {
  const { selection } = editor.state;

  // NodeSelection on a top-level leaf block (e.g. image, horizontalRule, codeBlock)
  if (selection instanceof NodeSelection) {
    const $pos = selection.$from;
    const parentDepth = $pos.depth;
    const index = $pos.index(parentDepth);
    return { parentDepth, index, pos: selection.from };
  }

  const { $from } = selection;
  if ($from.depth === 0) return null;

  // Prefer moving an item inside its immediate list / callout / toggleContent
  // when a sibling exists in the requested direction; otherwise fall back to
  // moving the outer top-level block so the user is never stuck inside a
  // single-item container.
  for (let depth = $from.depth; depth >= 1; depth--) {
    const parentDepth = depth - 1;
    const parent = $from.node(parentDepth);
    const index = $from.index(parentDepth);
    const targetIndex = index + direction;

    if (parentDepth === 0) {
      return { parentDepth: 0, index, pos: $from.before(1) };
    }

    if (
      INNER_MOVABLE_PARENTS.has(parent.type.name) &&
      targetIndex >= 0 &&
      targetIndex < parent.childCount
    ) {
      return { parentDepth, index, pos: $from.before(depth) };
    }
  }

  return { parentDepth: 0, index: $from.index(0), pos: $from.before(1) };
}

/**
 * Swap the active block (or list item) with its adjacent sibling in `direction`
 * (`-1` up, `1` down), preserving the exact caret or text selection inside the
 * moved block. Returns `true` whenever a valid block is targeted so Alt+Arrow
 * does not fall through to native paragraph-jump behavior at document edges.
 */
export function moveBlock(editor: Editor, direction: -1 | 1): boolean {
  if (!editor.isEditable) return false;
  const { state, view } = editor;
  const movable = findMovableBlock(editor, direction);
  if (!movable) return false;

  const { selection, doc } = state;
  const parent = movable.parentDepth === 0 ? doc : selection.$from.node(movable.parentDepth);
  const targetIndex = movable.index + direction;

  // Already at top/bottom edge — consume shortcut cleanly without moving.
  if (targetIndex < 0 || targetIndex >= parent.childCount) {
    return true;
  }

  const currentNode = parent.child(movable.index);
  const siblingNode = parent.child(targetIndex);

  let rangeStart: number;
  let rangeEnd: number;
  let replacement: Fragment;
  let selectionDelta: number;

  if (direction === -1) {
    rangeStart = movable.pos - siblingNode.nodeSize;
    rangeEnd = movable.pos + currentNode.nodeSize;
    replacement = Fragment.fromArray([currentNode, siblingNode]);
    selectionDelta = -siblingNode.nodeSize;
  } else {
    rangeStart = movable.pos;
    rangeEnd = movable.pos + currentNode.nodeSize + siblingNode.nodeSize;
    replacement = Fragment.fromArray([siblingNode, currentNode]);
    selectionDelta = siblingNode.nodeSize;
  }

  const tr = state.tr.replaceWith(rangeStart, rangeEnd, replacement);

  if (selection instanceof NodeSelection) {
    tr.setSelection(NodeSelection.create(tr.doc, selection.from + selectionDelta));
  } else {
    const movedBlockStart = movable.pos + selectionDelta;
    const movedBlockEnd = movedBlockStart + currentNode.nodeSize;
    const spansOtherBlocks =
      selection.from < movable.pos || selection.to > movable.pos + currentNode.nodeSize;
    if (spansOtherBlocks) {
      // Collapse multi-block selections into the moved block so head never
      // lands inside an unrelated sibling block after the swap.
      const collapsed = Math.max(
        movedBlockStart + 1,
        Math.min(movedBlockEnd - 1, selection.anchor + selectionDelta),
      );
      tr.setSelection(TextSelection.near(tr.doc.resolve(collapsed)));
    } else {
      const nextAnchor = Math.max(
        1,
        Math.min(tr.doc.content.size, selection.anchor + selectionDelta),
      );
      const nextHead = Math.max(
        1,
        Math.min(tr.doc.content.size, selection.head + selectionDelta),
      );
      tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead));
    }
  }

  view.dispatch(tr.scrollIntoView());
  return true;
}

const GRID_IMAGE_DROP_ATTR = "data-image-grid-drop";
const GRID_IMAGE_DROP_ACTIVE_ATTR = "data-image-grid-drop-active";

interface GridImageTarget {
  layoutRoot: HTMLElement;
  pos: number;
  node: ProseMirrorNode;
  dom: HTMLElement;
}

function draggedImageNode(view: EditorView, slice: Slice): ProseMirrorNode | null {
  if (!view.dragging) return null;
  if (slice.openStart !== 0 || slice.openEnd !== 0 || slice.content.childCount !== 1) {
    return null;
  }
  const node = slice.content.firstChild;
  return node?.type.name === "image" ? node : null;
}

function gridImageLayoutRoot(view: EditorView): HTMLElement | null {
  const layoutRoot = view.dom.closest("[data-image-layout]");
  return layoutRoot instanceof HTMLElement &&
    layoutRoot.getAttribute("data-image-layout") === "grid"
    ? layoutRoot
    : null;
}

function gridImageTarget(
  view: EditorView,
  clientX: number,
  clientY: number,
): GridImageTarget | null {
  const layoutRoot = gridImageLayoutRoot(view);
  if (!layoutRoot) return null;
  const hit = view.posAtCoords({ left: clientX, top: clientY });
  if (!hit || hit.inside < 0) return null;
  const $hit = view.state.doc.resolve(hit.inside);
  if ($hit.depth !== 0) return null;
  const node = $hit.nodeAfter;
  if (!node || node.type.name !== "image") return null;
  const dom = view.nodeDOM(hit.inside);
  if (!(dom instanceof HTMLElement) || dom.parentElement !== view.dom) return null;
  return { layoutRoot, pos: hit.inside, node, dom };
}

function gridImageDropSide(target: GridImageTarget, event: DragEvent): "before" | "after" {
  const rect = target.dom.getBoundingClientRect();
  return event.clientX > rect.left + rect.width / 2 ? "after" : "before";
}

/**
 * Keyboard block reordering (`Option+ArrowUp` / `Option+ArrowDown` on macOS,
 * `Alt+ArrowUp` / `Alt+ArrowDown` on Windows & Linux). Verified conflict-free
 * against `packages/core/shortcuts/definitions.ts`.
 */
export const MoveBlockExtension = Extension.create({
  name: "moveBlock",

  addKeyboardShortcuts() {
    return {
      "Alt-ArrowUp": () => moveBlock(this.editor, -1),
      "Alt-ArrowDown": () => moveBlock(this.editor, 1),
    };
  },

  addProseMirrorPlugins() {
    let markedTarget: HTMLElement | null = null;
    let markedLayout: HTMLElement | null = null;

    const clearIndicator = () => {
      markedTarget?.removeAttribute(GRID_IMAGE_DROP_ATTR);
      markedLayout?.removeAttribute(GRID_IMAGE_DROP_ACTIVE_ATTR);
      markedTarget = null;
      markedLayout = null;
    };

    const markIndicator = (target: GridImageTarget, side: "before" | "after") => {
      if (markedTarget === target.dom && markedLayout === target.layoutRoot) {
        markedTarget.setAttribute(GRID_IMAGE_DROP_ATTR, side);
        return;
      }
      clearIndicator();
      markedTarget = target.dom;
      markedLayout = target.layoutRoot;
      markedLayout.setAttribute(GRID_IMAGE_DROP_ACTIVE_ATTR, "");
      markedTarget.setAttribute(GRID_IMAGE_DROP_ATTR, side);
    };

    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            dragover(view, event) {
              const dragEvent = event as DragEvent;
              if (
                !view.dragging ||
                !draggedImageNode(view, view.dragging.slice)
              ) {
                clearIndicator();
                return false;
              }
              const target = gridImageTarget(view, dragEvent.clientX, dragEvent.clientY);
              if (!target) {
                clearIndicator();
                return false;
              }
              markIndicator(target, gridImageDropSide(target, dragEvent));
              return false;
            },
            dragleave(view, event) {
              const related = (event as DragEvent).relatedTarget;
              if (!(related instanceof Node) || !view.dom.contains(related)) {
                clearIndicator();
              }
              return false;
            },
          },
          handleDrop(view, event, slice, moved) {
            if (!view.dragging) return false;
            const dragged = draggedImageNode(view, slice);
            if (!dragged || !gridImageLayoutRoot(view)) {
              clearIndicator();
              return false;
            }
            // Focus before building the transaction so Tiptap's focus listener
            // cannot replace the state under a pending drop transaction.
            view.focus();
            const dragEvent = event as DragEvent;
            const target = gridImageTarget(view, dragEvent.clientX, dragEvent.clientY);
            if (!target) {
              clearIndicator();
              return false;
            }
            const insertPos =
              target.pos +
              (gridImageDropSide(target, dragEvent) === "after" ? target.node.nodeSize : 0);
            const tr = view.state.tr;
            if (moved) {
              const dragging = view.dragging as { node?: NodeSelection };
              if (dragging.node) dragging.node.replace(tr);
              else tr.deleteSelection();
            }
            const pos = tr.mapping.map(insertPos);
            const beforeInsert = tr.doc;
            tr.replaceRangeWith(pos, pos, dragged);
            const changed = !tr.doc.eq(beforeInsert);
            if (changed) {
              const $pos = tr.doc.resolve(pos);
              if (
                NodeSelection.isSelectable(dragged) &&
                $pos.nodeAfter?.sameMarkup(dragged)
              ) {
                tr.setSelection(new NodeSelection($pos));
              }
            }
            clearIndicator();
            if (changed) {
              view.dispatch(tr.setMeta("uiEvent", "drop"));
            }
            return true;
          },
        },
        view() {
          const clearOnEnd = () => clearIndicator();
          document.addEventListener("dragend", clearOnEnd, true);
          document.addEventListener("drop", clearOnEnd, true);
          return {
            destroy() {
              document.removeEventListener("dragend", clearOnEnd, true);
              document.removeEventListener("drop", clearOnEnd, true);
              clearIndicator();
            },
          };
        },
      }),
    ];
  },
});
