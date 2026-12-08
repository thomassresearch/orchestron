// Run against tests/performance/clip-arranger.html?workspace=1.
async (page, capture = true) => {
  await page.setViewportSize({width: 1440, height: 920});
  await page.waitForFunction(() => window.__clipTest);
  await page.evaluate(async () => {
    const {defaultScoreTrack} = await import("/src/lib/scoreSequencer.ts");
    const {migrateClipArrangement} = await import("/src/lib/clipArranger/migration.ts");
    const {store} = window.__clipTest, previous = store.getState();
    const seq = structuredClone(previous.sequencer);
    const piano = {...previous.sequencerInstruments[0], id:"piano", patchId:"piano-patch", midiChannel:1};
    const strings = {...piano, id:"strings", patchId:"strings-patch", midiChannel:2};
    const patches = [piano, strings].map((b,i) => ({...previous.patches[0], id:b.patchId, name:i ? "Strings" : "Studio Piano"}));
    patches[0].performance_controllers = [
      {node_id:"tone", label:"Tone", min:0, max:1, default:.7, scale:"linear", controller_type:"float"},
      {node_id:"pedal", label:"Pedal", min:0, max:1, default:0, scale:"linear", controller_type:"bool"},
    ];
    piano.performanceControllerMidiCCs = {tone:21, pedal:22};
    seq.tracks = seq.tracks.slice(0,1);
    Object.assign(seq.tracks[0], {midiChannel:1, name:"Piano melody"});
    seq.scoreTracks = [piano, strings].map((binding, i) => {
      const t = defaultScoreTrack(i+1, seq.timing);
      Object.assign(t, {id: binding.id + "-score", midiChannel: binding.midiChannel, name: i ? "Strings score" : "Piano chords",
        padLoopEnabled: true, padLoopRepeat: false});
      t.padLoopPattern.rootSequence = [{type:"pad", padIndex:0}];
      Object.assign(t.pads[0], {lengthBeats:4, stepCount:16,
        notes:[48,55,60,64].map((pitch,n) => ({id:"chord-"+n, pitch, startTicks:0, durationTicks:60480, velocity:84}))});
      return t;
    });
    seq.drummerTracks = []; seq.controllerSequencers = []; seq.arpeggiators = [];
    seq.clipArrangement = migrateClipArrangement(seq).model;
    const [melody, chords, stringsLane] = seq.clipArrangement.lanes;
    Object.assign(melody.clips[0], {name:"Opening melody", nameIsExplicit:true, length:8*20160});
    Object.assign(chords.clips[0], {id:"chords", name:"Sustained chords", nameIsExplicit:true, start:20160});
    stringsLane.clips = [];
    seq.clipArrangement.end = 12*20160;
    store.setState({sequencer:seq, sequencerInstruments:[piano, strings], patches});
  });
  const add = page.getByRole("combobox", {name:"Add track · Studio Piano", exact:true});
  await page.evaluate(() => window.__clipTest.store.setState({activeSessionState:"running"}));
  await page.waitForFunction(() => document.querySelector('select[aria-label="Add track · Studio Piano"]')?.disabled);
  const openMenu = () => page.getByRole("button", { name: "Instrument group · Studio Piano" }).click();
  const change = page.getByRole("menuitem", { name: "Change MIDI channel…" });
  await openMenu();
  if (!await change.isDisabled()) throw Error("Rack channel still editable during playback");
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__clipTest.store.setState({activeSessionState:"idle"}));
  await add.selectOption("score");
  const id = await page.evaluate(() => window.__clipTest.store.getState().sequencer.scoreTracks.at(-1).id);
  const destination = page.locator('[data-clip-lane="'+id+'"]');
  await destination.waitFor();
  const timeline = page.locator("[data-arranger-viewport]");
  const header = page.locator('[data-instrument-header="piano"]');
  const channel = header.locator('[data-instrument-channel]');
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const beatWidth = () => timeline.evaluate(el => parseFloat(el.style.getPropertyValue("--beat-width")));
  const beforePinch = await beatWidth();
  for (const target of [channel, page.locator('[data-instrument-row="piano"]')]) {
    const box = await target.boundingBox();
    const clientX = target === channel ? box.x + box.width / 2 : box.x + 400;
    const pinch = deltaY => page.evaluate(({clientX, clientY, deltaY}) =>
      !document.elementFromPoint(clientX, clientY).dispatchEvent(new WheelEvent("wheel", {
        bubbles: true, cancelable: true, ctrlKey: true, clientX, clientY, deltaY
      })), {clientX, clientY: box.y + box.height / 2, deltaY});
    check(await pinch(-20) && await beatWidth() > beforePinch, "Pinch over instrument header did not zoom in");
    if (capture && target === channel) await timeline.screenshot({path:"screenshots/arranger-instrument-header-zoom.png"});
    check(await pinch(20), "Pinch over instrument header did not zoom out");
    check(Math.abs(await beatWidth() - beforePinch) < 0.001, "Pinch did not restore the original zoom");
  }
  check(await page.locator("[data-instrument-channel]").count() === 2, "Expected exactly one channel per instrument");
  check(await page.locator("[data-instrument-controllers]").count() === 2, "Expected exactly one Controllers button per instrument");
  check(!await destination.locator("[data-instrument-channel],[data-lane-controllers]").count(), "Shared controls repeated on a child lane");
  await openMenu();
  await change.click();
  const picker = page.getByRole("combobox", { name: "MIDI input channel" });
  check(await picker.getByRole("option", { name: "CH02 · Strings", exact: true }).isDisabled(), "Occupied rack channel was available");
  await picker.selectOption({ label: "CH05" });
  check(await channel.textContent() === "CH05", "Instrument label did not follow the channel change");
  await page.waitForFunction(() => {
    const {sequencer:s} = window.__clipTest.store.getState();
    return [...s.tracks, ...s.scoreTracks.filter(t => t.id !== "strings-score")].every(t => t.midiChannel === 5);
  });
  const clip = page.locator('[data-arranger-clip="chords"]');
  const automation = header.getByRole("button", {name:"Automation", exact:true});
  const snapshot = () => page.evaluate(() => JSON.stringify(window.__clipTest.store.getState().sequencer));
  await clip.locator("[data-clip-header]").click();
  const generate = header.getByRole("button", {name:/Add controller lanes/});
  const dialog = page.getByRole("dialog", {name:"Add controller lanes"});
  const beforeOpen = await snapshot();
  await generate.click();
  check(await dialog.getByRole("checkbox").count() === 2, "Expected a choice per mapped CC");
  check(await snapshot() === beforeOpen, "Opening automation modified the song");
  await dialog.getByRole("checkbox").first().check();
  await dialog.getByRole("button", {name:"Apply (1)"}).click();
  await page.waitForFunction(() => window.__clipTest.store.getState().sequencer.controllerSequencers.length === 1);
  const curve = await page.evaluate(() => {
    const s = window.__clipTest.store.getState().sequencer;
    const t = s.controllerSequencers[0];
    return {cc:t.controllerNumber, channels:t.targetChannels, clip:s.clipArrangement.lanes.find(l => l.id === t.id).clips[0]};
  });
  check(curve.cc === 21 && curve.channels[0] === 5 && curve.clip.start === 20160 && curve.clip.length === 80640, "Curve timing or routing was incorrect");
  const generateAll = async () => {
    await generate.click();
    await dialog.getByRole("button", {name:"Select all"}).click();
    await dialog.getByRole("button", {name:"Apply (2)"}).click();
  };
  await generateAll();
  await page.waitForFunction(() => window.__clipTest.store.getState().sequencer.controllerSequencers.length === 2);
  const generated = await snapshot();
  await generateAll();
  check(await snapshot() === generated, "Generating twice changed existing curves");
  await page.evaluate(() => getSelection()?.removeAllRanges());
  if (capture) await timeline.screenshot({path:"screenshots/arranger-parallel-instrument-lanes.png"});
  const pianoToggle = header.locator("[data-instrument-toggle]");
  const stringsToggle = page.locator('[data-instrument-header="strings"] [data-instrument-toggle]');
  const summary = page.locator('[data-instrument-row="piano"] [data-instrument-overview]');
  await page.getByRole("button", {name:"Collapse all", exact:true}).click();
  check(await page.locator("[data-folded-instrument]").count() === 2, "Collapse all missed an instrument");
  check(await summary.locator(".instrument-music-line i").count() === 1, "Overlapping music should form one span");
  check(await summary.locator(".instrument-automation-line i").count() === 1, "Expected merged automation");
  check((await summary.boundingBox()).height <= 28, "Folded row is too tall");
  await stringsToggle.click({modifiers:["Alt"]});
  check(await summary.isVisible() && await stringsToggle.getAttribute("aria-expanded") === "true", "Alt-click did not isolate Strings");
  if (capture) {
    const box = await page.locator("[data-clip-performance]").boundingBox();
    const bottom = await page.locator('[data-clip-lane="strings-score"]').boundingBox();
    await page.screenshot({path:"screenshots/arranger-folded-instruments.png", clip:{...box, height:bottom.y + bottom.height - box.y + 2}});
  }
  await summary.click();
  check(await generate.isVisible(), "Expanding the overview lost automation or selection");
  await pianoToggle.click({modifiers:["Alt"]});
  check(await stringsToggle.getAttribute("aria-expanded") === "false", "Alt-click on an open instrument did not fold its siblings");
  await page.getByRole("button", {name:"Expand all", exact:true}).click();
  check(await snapshot() === generated, "Folding instruments modified the song");
  await header.locator("[data-instrument-controllers]").click();
  await page.locator('.ws-dock [data-mix-detail-instance="piano"]').waitFor();
  if (capture) await page.locator(".ws-shell").screenshot({path:"screenshots/perform-arrange-instrument-controls.png"});
  await header.locator("[data-instrument-controllers]").click();
  await automation.click();
  await page.setViewportSize({width:390, height:844});
  for (const language of ["english", "german", "french", "spanish"]) {
    await page.evaluate(lang => window.__clipTest.store.setState({guiLanguage:lang}), language);
    await header.scrollIntoViewIfNeeded();
    await timeline.evaluate(el => { el.scrollLeft = 180; });
    await page.waitForFunction(() => document.querySelector("[data-arranger-viewport]").scrollLeft > 0);
    check(await header.evaluate(el => {
      const boundary = el.parentElement.getBoundingClientRect();
      return [...el.querySelectorAll('button,select')].every(node => {
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return box.left >= boundary.left - 1 && box.right <= boundary.right + 1 && node.contains(hit);
      });
    }), "Instrument control extends into the timeline in " + language);
  }
  await page.evaluate(() => window.__clipTest.store.setState({guiLanguage:"english"}));
  await page.setViewportSize({width:1440,height:920});
  await timeline.evaluate(el => { el.scrollLeft = 0; });
  await clip.locator("[data-clip-header]").hover();
  const initialLeft = await clip.evaluate(el => el.style.left);
  async function move(target, foldedHeader) {
    if (foldedHeader) await foldedHeader.click();
    else await target.scrollIntoViewIfNeeded();
    await clip.locator("[data-clip-header]").hover();
    const frame = await clip.locator("[data-clip-header]").boundingBox();

    const x = frame.x + frame.width/2;
    await page.mouse.move(x, frame.y + frame.height/2);
    await page.mouse.down();
    if (foldedHeader) {
      const folded = await foldedHeader.boundingBox();
      await page.mouse.move(x, folded.y + folded.height / 2, {steps:8});
      await target.waitFor({timeout:2500});
    }
    const box = await target.locator("[data-clip-timeline]").boundingBox();
    await page.mouse.move(x, box.y + 18, {steps:8});
    await target.locator(".arranger-clip-drop").waitFor();
    await page.mouse.up();
    await target.locator('[data-arranger-clip="chords"]').waitFor();
    if (await clip.evaluate(el => el.style.left) !== initialLeft) throw Error("Vertical move changed song time");
  }
  await move(destination);
  await move(page.locator('[data-clip-lane="strings-score"]'), stringsToggle);
  const controls = page.getByRole("group", {name:"Arrangement changes"});
  await controls.getByRole("button", {name:"Undo",exact:true}).click();
  await destination.locator('[data-arranger-clip="chords"]').waitFor();
  await controls.getByRole("button", {name:"Redo",exact:true}).click();
  await page.locator('[data-clip-lane="strings-score"] [data-arranger-clip="chords"]').waitFor();
  await controls.getByRole("button", {name:"Apply",exact:true}).click();
  const routed = await page.evaluate(async () => {
    const {instrumentPlaybackState} = await import("/src/lib/clipArranger/instrumentLanes.ts");
    const {sequencer, sequencerInstruments} = window.__clipTest.store.getState();
    const lanes = sequencer.clipArrangement.lanes;
    const piano = lanes.find(l => l.id === "piano-score");
    const strings = lanes.find(l => l.id === "strings-score");
    const moved = strings.clips.find(c => c.id === "chords"), id = moved.children[0].definitionId;
    const played = instrumentPlaybackState(sequencer, sequencerInstruments).scoreTracks.find(t => t.id === strings.id);
    return moved.start === 20160 && played.midiChannel === 2 && strings.definitions.some(d => d.id === id)
      && !piano.definitions.some(d => d.id === id) && piano.clips.length === 0;
  });
  if (!routed) throw Error("Transferred clip must use the Strings instrument and independent Score music");

  await page.evaluate(async () => {
    const {removeClipLane} = await import("/src/store/clipActions.ts");
    const seq = window.__clipTest.store.getState().sequencer;
    for (const lane of seq.clipArrangement.lanes.filter(l => l.instrumentId === "piano" && l.source === "score")) removeClipLane(lane.id);
  });
  const melody = page.locator('[data-clip-lane][data-instrument-id="piano"]');
  const instrumentRow = await page.locator('[data-instrument-row="piano"]').boundingBox();
  const sequencerTitle = await melody.getByRole("button", {name: /^▸ Piano melody/}).boundingBox();
  const clipBounds = await melody.locator("[data-arranger-clip]").first().boundingBox();
  check(instrumentRow.y + instrumentRow.height <= clipBounds.y, "Single-lane clip overlaps the instrument header");
  check(sequencerTitle.y < clipBounds.y + clipBounds.height && sequencerTitle.y + sequencerTitle.height > clipBounds.y,
    "Single-lane clip is misaligned with its sequencer title");
  await melody.getByRole("button", {name:"Rename track: Piano melody"}).click();
  const name = melody.getByRole("textbox", {name:"Device name"});
  await name.fill("Bassline");
  await name.press("Enter");
  await melody.getByRole("button", {name:/^▸ Bassline/}).click();
  if (capture) {
    await melody.locator(":scope > .sticky").screenshot({path:"screenshots/arranger-track-name.png"});
    await timeline.screenshot({path:"screenshots/arranger-expanded-track.png"});
  }
  await header.locator("[data-instrument-controllers]").click();
  await page.evaluate(async () => {
    const {removeClipLane} = await import("/src/store/clipActions.ts");
    const seq = window.__clipTest.store.getState().sequencer;
    for (const lane of seq.clipArrangement.lanes.filter(l => l.instrumentId === "piano")) removeClipLane(lane.id);
  });
  check(await page.locator(".ws-dock [data-mix-detail-instance=piano]").isVisible(), "Deleting the last lane closed the instrument dock");
  check(await header.locator("[data-instrument-channel]").count() === 1, "Empty instrument lost its channel");
  await page.evaluate(() => window.__clipTest.store.getState().removeSequencerInstrument("piano"));
  const assign = header.getByRole("combobox",{name:"Assign instrument",exact:true});
  await assign.waitFor();
  check(!await page.locator(".ws-dock [data-mix-detail-instance=piano]").count(), "Removed instrument kept a stale dock");
  await assign.selectOption("__add_instrument__");
  await page.getByRole("dialog").getByRole("button",{name:"Cancel",exact:true}).click();
  await assign.selectOption("strings");
  await page.waitForFunction(() => window.__clipTest.store.getState().sequencer.controllerSequencers.every(t =>
    t.automationTarget.instrumentId === "strings" && t.automationSuspended));
  check(!await header.count(), "Orphan group remained after assignment");
}
