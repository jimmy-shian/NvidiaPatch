/**
 * Pure utility functions for pointer-based skill list drag reordering.
 */

/**
 * Immutably moves an item in `list` from `fromIndex` to `toIndex`.
 * @template T
 * @param {T[]} list
 * @param {number} fromIndex
 * @param {number} toIndex
 * @returns {T[]}
 */
export function moveItem(list, fromIndex, toIndex) {
  if (!Array.isArray(list)) return [];
  const len = list.length;
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex === toIndex ||
    fromIndex < 0 ||
    fromIndex >= len ||
    toIndex < 0 ||
    toIndex >= len
  ) {
    return list.slice();
  }
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Resolves the target slot index based on the floating card's vertical center
 * against the midpoints of neighboring item rects `{ top, bottom }`.
 * Supports crossing multiple slots upward or downward within a single frame.
 *
 * @param {number} currentIndex
 * @param {number} dragCenterY
 * @param {Array<{ top: number, bottom: number } | null>} itemRects
 * @returns {number}
 */
export function resolveTargetIndex(currentIndex, dragCenterY, itemRects) {
  if (!Array.isArray(itemRects) || itemRects.length === 0) {
    return currentIndex;
  }
  if (typeof dragCenterY !== 'number' || !Number.isFinite(dragCenterY)) {
    return currentIndex;
  }

  let target = Math.max(0, Math.min(itemRects.length - 1, currentIndex));

  // Scan upward across slot midpoints
  while (target > 0) {
    const prevRect = itemRects[target - 1];
    if (!prevRect || typeof prevRect.top !== 'number' || typeof prevRect.bottom !== 'number') {
      break;
    }
    const prevMid = (prevRect.top + prevRect.bottom) / 2;
    if (dragCenterY < prevMid) {
      target -= 1;
    } else {
      break;
    }
  }

  // Scan downward across slot midpoints
  while (target < itemRects.length - 1) {
    const nextRect = itemRects[target + 1];
    if (!nextRect || typeof nextRect.top !== 'number' || typeof nextRect.bottom !== 'number') {
      break;
    }
    const nextMid = (nextRect.top + nextRect.bottom) / 2;
    if (dragCenterY > nextMid) {
      target += 1;
    } else {
      break;
    }
  }

  return target;
}

/**
 * Computes smooth vertical auto-scroll speed (px per frame) when the pointer
 * enters within `edgeZone` px of the scroll container's top or bottom edge.
 * Returns negative to scroll up, positive to scroll down, and 0 in the middle.
 *
 * @param {number} pointerY
 * @param {{ top: number, bottom: number } | null | undefined} containerRect
 * @param {number} [edgeZone=56]
 * @param {number} [maxSpeed=12]
 * @returns {number}
 */
export function computeAutoScrollDelta(pointerY, containerRect, edgeZone = 56, maxSpeed = 12) {
  if (
    !containerRect ||
    typeof pointerY !== 'number' ||
    !Number.isFinite(pointerY) ||
    typeof containerRect.top !== 'number' ||
    typeof containerRect.bottom !== 'number'
  ) {
    return 0;
  }

  const height = containerRect.bottom - containerRect.top;
  if (height <= 0 || edgeZone <= 0 || maxSpeed <= 0) {
    return 0;
  }

  const zone = Math.min(edgeZone, height / 2);
  const topThreshold = containerRect.top + zone;
  const bottomThreshold = containerRect.bottom - zone;

  if (pointerY < topThreshold) {
    const ratio = Math.min(1, Math.max(0, (topThreshold - pointerY) / zone));
    return ratio > 0 ? -(ratio * maxSpeed) : 0;
  }

  if (pointerY > bottomThreshold) {
    const ratio = Math.min(1, Math.max(0, (pointerY - bottomThreshold) / zone));
    return ratio > 0 ? ratio * maxSpeed : 0;
  }

  return 0;
}
