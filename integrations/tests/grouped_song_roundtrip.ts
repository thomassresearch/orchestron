// Exercise the same validation, rename and history functions used by the arranger.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { arrangementTimings } from "../../frontend/src/lib/clipArranger/migration";
import { validateArrangement } from "../../frontend/src/lib/clipArranger/model";
import { editClipGroup } from "../../frontend/src/lib/clipArranger/clipGroups";
import { readClipHistory, recordClipEdit, replayClipEdit } from "../../frontend/src/lib/clipArranger/history";

const {config} = JSON.parse(readFileSync(process.argv[2], "utf8"));
const state = config.sequencer;
const model = state.clipArrangement;
const timings = arrangementTimings(state);
validateArrangement(model, timings);
const history = readClipHistory(state.clipHistory, model, timings, state);
assert.ok(history.cursor > 0);
const undone = replayClipEdit(history, model, false, timings);
assert.equal(undone.model.clipGroups.length, model.clipGroups.length - 1);
const redone = replayClipEdit(undone.history, undone.model, true, timings);
assert.deepEqual(redone.model, model);
const renamed = editClipGroup(model, "chorus", "Reprise", timings);
const edited = recordClipEdit(redone.history, model, renamed, "Rename chorus", timings);
assert.deepEqual(replayClipEdit(edited, renamed, false, timings).model, model);
process.stdout.write(JSON.stringify({...config, sequencer: {...state, clipArrangement: renamed, clipHistory: edited}}));
