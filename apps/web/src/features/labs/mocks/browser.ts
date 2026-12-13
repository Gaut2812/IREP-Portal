/**
 * Starts MSW in the browser. Imported only through a dynamic import behind USE_MOCKS (LabsProviders),
 * so a production build without NEXT_PUBLIC_USE_MOCKS contains none of the mock layer.
 */
import { setupWorker } from "msw/browser";
import { loadChaosFromBrowser } from "./chaos";
import { handlers } from "./handlers";
import { getPreset, loadPresetFromBrowser } from "./presets";

let started: Promise<unknown> | null = null;

export function startLabMocks(): Promise<unknown> {
  if (!started) {
    loadPresetFromBrowser();
    loadChaosFromBrowser();
    // Preset "browser-no-folder-link": act like Firefox or Safari, which have no folder picker.
    if (getPreset() === "browser-no-folder-link") delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    // Only lab calls are mocked; every other portal call goes to the real API.
    // Development only: this worker takes the "/" scope, which the parent screen's /sw.js also uses. Parents never
    // open lab pages; if you test both in one browser profile with mocks on, reload the parent screen to restore sw.js.
    started = setupWorker(...handlers).start({ onUnhandledRequest: "bypass", quiet: true });
  }
  return started;
}
