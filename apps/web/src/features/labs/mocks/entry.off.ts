/** Stand-in for entry.ts when mocks are off (see next.config.ts). Must export the same names. */
export async function startLabMocks(): Promise<unknown> {
  return undefined;
}

export function MockDevPanel(): null {
  return null;
}

export function createMockTransport(): never {
  throw new Error("Mock terminals exist only in a mocks build (NEXT_PUBLIC_USE_MOCKS=true).");
}

export function createMockEvents(): never {
  throw new Error("Mock session events exist only in a mocks build (NEXT_PUBLIC_USE_MOCKS=true).");
}

export function createMockSpectate(): never {
  throw new Error("The mock live view exists only in a mocks build (NEXT_PUBLIC_USE_MOCKS=true).");
}

export function createMockKernelWire(): never {
  throw new Error("Mock notebook kernels exist only in a mocks build (NEXT_PUBLIC_USE_MOCKS=true).");
}
