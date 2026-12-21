"use client";

import { useSyncExternalStore } from "react";
import {
  AMBIENT_STORAGE_KEY,
  defaultAmbientPreferences,
  parseAmbientPreferences,
  type AmbientPreferences,
} from "@/app/lib/ambient-background";

const eventName = "krythiq:ambient-background-change";
const defaultSnapshot = JSON.stringify(defaultAmbientPreferences);
let memorySnapshot = defaultSnapshot;
let storageUnavailable = false;

function getSnapshot() {
  if (storageUnavailable) return memorySnapshot;
  try {
    return window.localStorage.getItem(AMBIENT_STORAGE_KEY) ?? defaultSnapshot;
  } catch {
    return memorySnapshot;
  }
}

function syncDocumentPreference() {
  document.documentElement.toggleAttribute("data-ambient-disabled", !parseAmbientPreferences(getSnapshot()).enabled);
}

function subscribe(callback: () => void) {
  const onChange = () => {
    syncDocumentPreference();
    callback();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === AMBIENT_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener(eventName, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(eventName, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function updateAmbientPreferences(update: Partial<AmbientPreferences>) {
  const next = JSON.stringify({ ...parseAmbientPreferences(getSnapshot()), ...update });
  memorySnapshot = JSON.stringify(parseAmbientPreferences(next));
  try {
    window.localStorage.setItem(AMBIENT_STORAGE_KEY, memorySnapshot);
  } catch {
    // The current session still uses the preference when browser storage is unavailable.
    storageUnavailable = true;
  }
  syncDocumentPreference();
  window.dispatchEvent(new Event(eventName));
}

export function useAmbientPreferences() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => defaultSnapshot);
  return parseAmbientPreferences(snapshot);
}
