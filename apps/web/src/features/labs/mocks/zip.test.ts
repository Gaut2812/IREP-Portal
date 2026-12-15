import { describe, expect, it } from "vitest";
import { crc32, makeZip } from "./zip";

describe("zip", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("writes local headers, a central directory and an end record", () => {
    const z = makeZip([{ path: "a/", content: "" }, { path: "a/b.txt", content: "hello" }]);
    const view = new DataView(z.buffer, z.byteOffset, z.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = z.byteLength - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);   // two entries
    expect(new TextDecoder().decode(z)).toContain("hello");
  });
});
