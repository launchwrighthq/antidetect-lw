// The "Warm up" action of the bulk selection bar (warm-up spec 2.11, R10; bulk-actions spec
// 2.8). It opens the warm-up dialog with the selected profile ids in the shown order.

import { Button } from "../ui/Button.tsx";

export interface WarmupSelectionButtonProps {
  // The selected profile ids in the order the grid shows them.
  selectedIds: string[];
  onOpen(ids: string[]): void;
}

export function WarmupSelectionButton({ selectedIds, onOpen }: WarmupSelectionButtonProps) {
  return (
    <Button variant="secondary" size="sm" disabled={selectedIds.length === 0} onClick={() => onOpen([...selectedIds])}>
      Warm up
    </Button>
  );
}
