/**
 * Core Algorithms for POS Optimization
 */

// Sorting Algorithm: QuickSort for rapid product/transaction sorting
export function quickSort(arr, key, ascending = true) {
  if (arr.length <= 1) return arr;

  const pivot = arr[Math.floor(arr.length / 2)];
  const left = [];
  const right = [];
  const equal = [];

  for (let item of arr) {
    let itemVal = item[key];
    let pivotVal = pivot[key];

    // Handle strings gracefully
    if (typeof itemVal === 'string') itemVal = itemVal.toLowerCase();
    if (typeof pivotVal === 'string') pivotVal = pivotVal.toLowerCase();

    if (itemVal < pivotVal) {
      ascending ? left.push(item) : right.push(item);
    } else if (itemVal > pivotVal) {
      ascending ? right.push(item) : left.push(item);
    } else {
      equal.push(item);
    }
  }

  return [...quickSort(left, key, ascending), ...equal, ...quickSort(right, key, ascending)];
}
