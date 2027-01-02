import assert from "node:assert/strict";
import test from "node:test";
import { comparisonStatus, inventoryIsComplete, selectScanBlobs } from "./scan-coverage.ts";

test("coverage reflects oversized, unknown, capped and unloaded candidates", () => {
  const limits = { maxFiles: 2, maxBytes: 20, maxFileBytes: () => 10 };
  for (const candidates of [[{ size: 11 }], [{}], [{ size: 1 }, { size: 1 }, { size: 1 }]]) {
    const selection = selectScanBlobs(candidates, limits);
    assert.equal(inventoryIsComplete(selection.candidateCount, selection.selected.length, selection.selected.length), false);
  }
  const selection = selectScanBlobs([{ size: 1 }, { size: 2 }], limits);
  assert.equal(inventoryIsComplete(selection.candidateCount, selection.selected.length, 1), false);
  assert.equal(inventoryIsComplete(selection.candidateCount, selection.selected.length, 2), true);
  const byteLimited = selectScanBlobs([{ size: 8 }, { size: 8 }, { size: 2 }], { ...limits, maxFiles: 3, maxBytes: 10 });
  assert.deepEqual(byteLimited.selected.map((blob) => blob.size), [8, 2]);
  assert.deepEqual(byteLimited.skipped.map((blob) => blob.size), [8]);
});

test("incomplete baselines never label absent findings as new", () => {
  assert.equal(comparisonStatus(true, false, false), "not-compared");
  assert.equal(comparisonStatus(true, true, false), "existing");
  assert.equal(comparisonStatus(true, false, true), "new");
  assert.equal(comparisonStatus(false, false, true), "not-compared");
});
