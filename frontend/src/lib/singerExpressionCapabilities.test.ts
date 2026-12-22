import { expect, it } from "vitest";
import type { Profile } from "../api/singer";
import { expressionParts, supportFor } from "./singerExpressionCapabilities";
import type { SingerConfig } from "./singer";

it("counts active slots, dedicated models, mixed unison and unavailable metadata separately", () => {
  const voices = ["a", "b"].map((bankId, i) => ({
    bankId, digest: bankId.repeat(64), version: "1", adapterRevision: "1",
    controls: i ? ["pitchCents"] : ["pitchCents", "tension"],
  })) as Profile[];
  const config: SingerConfig = {version:1, voices, count:5, mode:"doubled", harmony:{
    version:1, method:"chromatic", parts:[
      {interval:0, levelDb:0, voiceDigest:voices[1].digest},
      {interval:4, levelDb:-3, voiceDigest:voices[0].digest},
    ],
  }};
  const {parts} = expressionParts(config, "lead", voices);
  expect(supportFor(parts,"tension")).toMatchObject({total:5, supported:2, status:"partial"});
  expect(supportFor(parts.slice(1),"tension").status).toBe("full");
  expect(supportFor(parts.slice(0,1),"tension").status).toBe("none");
  expect(supportFor(expressionParts(config,"lead",voices.slice(1)).parts,"tension").unknown).toBe(2);
  delete config.harmony;
  expect(supportFor(expressionParts(config,"lead",voices).parts,"tension").supported).toBe(3);
});
