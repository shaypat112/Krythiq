export const AMBIENT_STORAGE_KEY = "krythiq:ambient-background";

export type AmbientPreferences = {
  enabled: boolean;
  sharpness: number;
};

export const defaultAmbientPreferences: AmbientPreferences = {
  enabled: true,
  sharpness: 80,
};

export function parseAmbientPreferences(value: string | null): AmbientPreferences {
  try {
    const stored = JSON.parse(value ?? "null");
    return {
      enabled: typeof stored?.enabled === "boolean" ? stored.enabled : defaultAmbientPreferences.enabled,
      sharpness: typeof stored?.sharpness === "number" && Number.isFinite(stored.sharpness)
        ? Math.round(Math.min(100, Math.max(0, stored.sharpness)))
        : defaultAmbientPreferences.sharpness,
    };
  } catch {
    return defaultAmbientPreferences;
  }
}
