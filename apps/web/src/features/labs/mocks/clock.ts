/** Mock clock. Tests move it forward with `advanceMockClock`; the browser uses real time. */
let offsetMs = 0;

export const mockNow = (): number => Date.now() + offsetMs;
export const mockIso = (deltaMs = 0): string => new Date(mockNow() + deltaMs).toISOString();
export const advanceMockClock = (ms: number): void => { offsetMs += ms; };
export const resetMockClock = (): void => { offsetMs = 0; };

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
