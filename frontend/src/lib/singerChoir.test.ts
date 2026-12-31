import { expect, it } from "vitest";
import fixture from "../../../backend/tests/fixtures/singer/harmony.json";
import { readSinger } from "./singer";
import { neuralPasses, singerLayout } from "./singerChoir";

it("matches the renderer's active voice order, parts and pass counts", () => {
  for (const test of fixture.layouts) {
    const voices = Array.from({ length: test.voices }, (_, i) => ({
      bankId: String(i),
      version: "1",
      digest: String(i).repeat(64),
      adapterRevision: "1",
    }));
    const parts = fixture.harmony.parts.map((p, i) => {
      const bank = test.dedicated?.[i];
      return bank == null ? p : { ...p, voiceDigest: voices[bank].digest };
    });
    const singer = readSinger({
      version: 1,
      voices,
      count: test.count,
      harmony: { ...fixture.harmony, parts },
    }).singer!;
    const { active, rows } = singerLayout(singer);
    expect(rows.map((row) => row.map((d) => d[0]).join(""))).toEqual(test.rows);
    expect(active[0].digest).toEqual(rows[0][0]);
    expect(
      (["doubled", "hybrid", "independent"] as const).map((mode) => neuralPasses({ ...singer, mode })),
    ).toEqual(test.passes);
    expect(() => readSinger({ ...singer, count: 2 })).toThrow();
    expect(() =>
      readSinger({ ...singer, harmony: { ...fixture.harmony, parts: [parts[0], parts[0]] } }),
    ).toThrow();
    expect(() =>
      readSinger({
        ...singer,
        harmony: { ...fixture.harmony, parts: [parts[0], { ...parts[1], voiceDigest: "f".repeat(64) }] },
      }),
    ).toThrow();
  }
});
