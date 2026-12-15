"use client";

/**
 * Dev panel for picking a mock preset (plan v1.5 §5.5). Rendered only when mocks are on, and loaded through
 * the mock layer's dynamic import, so production builds never ship it. Developer-facing English text.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getChaos, setChaos } from "../../mocks/chaos";
import { getPreset, PRESETS, setPreset, type PresetId } from "../../mocks/presets";

const GROUPS = ["launch", "session", "files", "assessment", "trainer", "notebook", "browser"] as const;

export default function MockDevPanel() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [preset, setLocal] = useState<PresetId>(getPreset());
  const [chaos, setChaosLocal] = useState(getChaos().enabled);

  const choose = (id: PresetId) => {
    setPreset(id);
    setLocal(id);
    qc.invalidateQueries({ queryKey: ["labs"] });
  };

  const toggleChaos = (enabled: boolean) => {
    setChaos({ enabled });
    setChaosLocal(enabled);
  };

  return (
    <div lang="en" className="fixed bottom-4 right-4 z-50 text-label" data-testid="mock-dev-panel">
      {open ? (
        <div role="dialog" aria-label="Lab mock presets" className="w-80 max-h-[70vh] overflow-auto rounded-card bg-surface p-3 shadow-card border border-line">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-ink">Lab mocks</span>
            <button type="button" onClick={() => setOpen(false)} className="rounded px-2 py-1 text-muted hover:bg-surface-2">Close</button>
          </div>
          <label className="mb-2 flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-surface-2">
            <input type="checkbox" checked={chaos} onChange={(e) => toggleChaos(e.target.checked)} />
            <span className="text-ink-soft">Bad network (slow answers, about 1 in 20 requests dropped)</span>
          </label>
          {GROUPS.map((g) => (
            <fieldset key={g} className="mb-2">
              <legend className="mb-1 text-muted capitalize">{g}</legend>
              {PRESETS.filter((p) => p.group === g).map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-surface-2">
                  <input type="radio" name="lab-mock-preset" checked={preset === p.id} onChange={() => choose(p.id)} />
                  <span className="text-ink-soft">{p.label}</span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="rounded-full bg-navy px-3 py-2 text-surface shadow-card">
          Lab mocks: {preset}{chaos ? " + bad network" : ""}
        </button>
      )}
    </div>
  );
}
