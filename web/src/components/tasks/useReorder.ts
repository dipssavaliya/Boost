import { useState, type DragEvent, type KeyboardEvent } from "react";

/**
 * Drag to reorder, with a keyboard way that does the same thing: focus the handle and press
 * the up or down arrow. Returns props for each row and for its handle.
 */
export function useReorder<T extends { id: string }>(items: T[], onOrder: (ids: string[]) => void) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  function move(id: string, to: number) {
    const ids = items.map((i) => i.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    onOrder(ids);
  }

  return {
    rowProps(id: string) {
      return {
        onDragOver: (e: DragEvent) => {
          if (!dragging) return;
          e.preventDefault();
          setOver(id);
        },
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          if (dragging && dragging !== id) move(dragging, items.findIndex((i) => i.id === id));
          setDragging(null);
          setOver(null);
        },
        "data-drop-target": over === id && dragging !== id ? "true" : undefined,
      };
    },
    handleProps(id: string, label: string) {
      return {
        draggable: true,
        onDragStart: (e: DragEvent) => {
          setDragging(id);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
        },
        onDragEnd: () => {
          setDragging(null);
          setOver(null);
        },
        onKeyDown: (e: KeyboardEvent) => {
          const index = items.findIndex((i) => i.id === id);
          if (e.key === "ArrowUp") {
            e.preventDefault();
            move(id, index - 1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            move(id, index + 1);
          }
        },
        "aria-label": `Move ${label}. Use the up and down arrow keys.`,
        title: "Drag, or use the arrow keys, to change the order",
      };
    },
  };
}
