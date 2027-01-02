type TreeBlob = { size?: number };

// Candidates have already been filtered by scope and ignore rules. Unknown sizes
// are excluded because the byte budget cannot be enforced for them.
export function selectScanBlobs<T extends TreeBlob>(
  candidates: T[],
  limits: { maxFiles: number; maxBytes: number; maxFileBytes: (blob: T) => number },
) {
  const selected: T[] = [];
  const skipped: T[] = [];
  let bytes = 0;
  for (const blob of candidates) {
    if (blob.size === undefined || blob.size > limits.maxFileBytes(blob) || selected.length >= limits.maxFiles || bytes + blob.size > limits.maxBytes) {
      skipped.push(blob);
      continue;
    }
    selected.push(blob);
    bytes += blob.size!;
  }
  return { selected, skipped, candidateCount: candidates.length };
}

export function inventoryIsComplete(candidateCount: number, selectedCount: number, loadedCount: number) {
  return candidateCount === selectedCount && selectedCount === loadedCount;
}

export function comparisonStatus(comparable: boolean, presentInBase: boolean, baseComplete: boolean) {
  if (!comparable) return "not-compared" as const;
  if (presentInBase) return "existing" as const;
  return baseComplete ? "new" as const : "not-compared" as const;
}
