// Run against tests/performance/clip-arranger.html?workspace=1.
async page => {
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
  const add = page.getByRole("combobox", {name:"Add lane · Studio Piano", exact:true});
  await page.evaluate(() => window.__clipTest.store.setState({activeSessionState:"running"}));
  await page.waitForFunction(() => document.querySelector('select[aria-label="Add lane · Studio Piano"]')?.disabled);
  await page.evaluate(() => window.__clipTest.store.setState({activeSessionState:"idle"}));
  await add.selectOption("score");
  const id = await page.evaluate(() => window.__clipTest.store.getState().sequencer.scoreTracks.at(-1).id);
  const destination = page.locator('[data-clip-lane="'+id+'"]');
  await destination.waitFor();
  const timeline = page.locator("[data-arranger-viewport]");
  await timeline.screenshot({path:"screenshots/arranger-parallel-instrument-lanes.png"});
  const clip = page.locator('[data-arranger-clip="chords"]');
  const initialLeft = await clip.evaluate(el => el.style.left);
  async function move(target) {
    const frame = await clip.locator("[data-clip-header]").boundingBox();
    const box = await target.locator("[data-clip-timeline]").boundingBox();
    const x = frame.x + frame.width/2;
    await page.mouse.move(x, frame.y + frame.height/2);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 18, {steps:8});
    await target.locator(".arranger-clip-drop").waitFor();
    await page.mouse.up();
    await target.locator('[data-arranger-clip="chords"]').waitFor();
    if (await clip.evaluate(el => el.style.left) !== initialLeft) throw Error("Vertical move changed song time");
  }
  await move(destination);
  await move(page.locator('[data-clip-lane="strings-score"]'));
  const controls = page.getByRole("group", {name:"Arrangement changes"});
  await controls.getByRole("button", {name:"Undo",exact:true}).click();
  await destination.locator('[data-arranger-clip="chords"]').waitFor();
  await controls.getByRole("button", {name:"Redo",exact:true}).click();
  await page.locator('[data-clip-lane="strings-score"] [data-arranger-clip="chords"]').waitFor();
  await controls.getByRole("button", {name:"Save",exact:true}).click();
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
}
