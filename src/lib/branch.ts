/** Which menu items a branch sells. An item is sold everywhere unless it is listed as hidden at that branch. Pure logic, unit tested. */
export interface HiddenAt { menu_item_id: number; location_id: number }

export function soldAt<T extends { id: number }>(items: T[], hidden: HiddenAt[], locationId: number | null | undefined): T[] {
  if (!locationId) return items;                                    // no branch given: everything (the menu manager)
  const blocked = new Set(hidden.filter((h) => h.location_id === locationId).map((h) => h.menu_item_id));
  return items.filter((i) => !blocked.has(i.id));
}

/** Names of the branches where an item is NOT sold. */
export const hiddenBranchNames = (itemId: number, hidden: HiddenAt[], branches: { id: number; name: string }[]): string[] =>
  hidden.filter((h) => h.menu_item_id === itemId).map((h) => branches.find((b) => b.id === h.location_id)?.name ?? '?');
