"use client";

import { useId } from "react";
import { updateAmbientPreferences, useAmbientPreferences } from "@/app/components/ambient-preferences";
import { defaultAmbientPreferences } from "@/app/lib/ambient-background";
import { Button } from "@/components/ui/button";
import { SectionCard, Toggle } from "./primitives";

export function AppearanceSettings() {
  const { enabled, sharpness } = useAmbientPreferences();
  const sharpnessId = useId();

  return (
    <SectionCard title="Appearance" description="Make the background comfortable for your display. Changes apply immediately and are saved in this browser.">
      <Toggle
        label="Glass shards background"
        description="Show the subtle ambient background across Krythiq. Turn it off for a plain black background."
        checked={enabled}
        onChange={(value) => updateAmbientPreferences({ enabled: value })}
      />
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <label htmlFor={sharpnessId} className="text-sm font-medium">Background sharpness</label>
          <output htmlFor={sharpnessId} className="text-sm tabular-nums text-muted-foreground">{sharpness}%</output>
        </div>
        <input
          id={sharpnessId}
          type="range"
          min={0}
          max={100}
          step={5}
          value={sharpness}
          disabled={!enabled}
          onChange={(event) => updateAmbientPreferences({ sharpness: Number(event.target.value) })}
          className="w-full cursor-pointer accent-foreground disabled:cursor-not-allowed disabled:opacity-40"
        />
        <div className="flex justify-between text-xs text-muted-foreground"><span>Soft</span><span>Sharp</span></div>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={() => updateAmbientPreferences(defaultAmbientPreferences)}>
        Reset appearance
      </Button>
    </SectionCard>
  );
}
