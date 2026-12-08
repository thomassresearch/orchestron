import { expect, test } from "vitest";
import { nativeJsonBlob } from "./nativeBundle";

test("native export parts preserve JSON escaping, unicode and omitted fields", async () => {
  const payload = {
    "𝄞": Array.from({ length: 500 }, () => ({ name: 'a"\\\n𝄞'.repeat(100), x: undefined })),
    values: [null, undefined, 0.25, false, {}, [], -0, 1e-9]
  };
  const blob = nativeJsonBlob(payload);
  expect(blob.type).toBe("application/json");
  expect(await blob.text()).toBe(JSON.stringify(payload));
});
