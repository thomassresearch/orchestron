// Run on clip-arranger.html?workspace=1. Only the isolated fixture store is modified.
async page => {
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(() => {
    const {store} = window.__clipTest;
    const sequencer = structuredClone(store.getState().sequencer);
    const model = sequencer.clipArrangement;
    model.lanes = model.lanes.slice(0, 1);
    const lane = model.lanes[0], clip = lane.clips[0];
    const bass = lane.definitions.find(d => d.kind === 'pattern');
    bass.name = 'Bassline';
    clip.children = [{id:'bass-placement',definitionId:bass.id}];
    lane.cycleTicks = null;
    clip.mode = 'once';
    clip.name = 'Bass ending';
    clip.length = 4 * 20160;
    clip.start = clip.offset = 0;
    model.end = 16 * 20160;
    lane.clips = [clip];
    model.revision++;
    store.setState({sequencer});
  });
  const lane = page.locator('[data-clip-lane]').first();
  await lane.getByRole('button',{expanded:false,name:/▸/}).click();
  const bars = lane.getByTitle('pattern: Bassline',{exact:true});
  const save = page.getByRole('button',{name:'Save',exact:true});
  const handle = lane.getByRole('button',{name:'Drag to repeat'}).first();
  async function dragOnePlacement(cancel) {
    const button = await handle.boundingBox();
    const width = await handle.evaluate(el => el.closest('[data-structure-node]').getBoundingClientRect().width);
    const x = button.x + button.width / 2, y = button.y + button.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + width, y, {steps:6});
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  await dragOnePlacement(true);
  if (await bars.count() !== 1 || await save.isEnabled()) throw Error('Cancelling repeat changed the arrangement');
  await dragOnePlacement(false);
  await save.click();
  await bars.nth(1).waitFor();
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await bars.nth(1).waitFor({state:'detached'});
  await bars.first().click({button:'right'});
  await page.getByRole('menuitem',{name:'Repeat…',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Repeat…'});
  await dialog.getByRole('spinbutton').fill('4');
  await dialog.getByRole('button',{name:'Repeat',exact:true}).click();
  await bars.nth(3).waitFor();
  await save.click();
  await bars.nth(1).click();
  await bars.nth(3).click({modifiers:['Shift']});
  await bars.nth(2).click({button:'right'});
  await page.getByRole('menuitem',{name:'Create variation for selection'}).waitFor();
  await page.getByRole('region',{name:'Arrange',exact:true}).screenshot({path:'screenshots/arranger-linked-placements.png'});
  await page.getByRole('menuitem',{name:'Create variation for selection'}).click();
  await save.click();
  const ids = await page.evaluate(() => window.__clipTest.store.getState().sequencer.clipArrangement.lanes[0].clips[0].children.map(n=>n.definitionId));
  if (ids.length!==4 || ids[0]===ids[1] || new Set(ids.slice(1)).size!==1) throw Error('Expected A B B B');
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await bars.nth(3).waitFor();
  await page.evaluate(() => {
    const {store} = window.__clipTest;
    const sequencer = structuredClone(store.getState().sequencer);
    const model = sequencer.clipArrangement, lane = model.lanes[0], clip = lane.clips[0];
    const bass = lane.definitions.find(d => d.name === 'Bassline');
    lane.definitions.push({id:'legacy-phrase',kind:'group',name:'Verse',revision:0,
      children:[{id:'lead-in',restTicks:4*20160},{id:'last-bass',definitionId:bass.id,mode:'loop'}]});
    clip.children = [{id:'placed-verse',definitionId:'legacy-phrase'}];
    clip.mode='once';
    clip.length=model.end=24*20160;
    model.version=6;
    model.revision++;
    store.setState({sequencer});
  });
  await bars.nth(4).waitFor();
  await bars.nth(2).click();
  await bars.nth(3).click({modifiers:['Shift']});
  await bars.nth(3).click({button:'right'});
  await page.getByRole('menuitem',{name:'Create variation for selection'}).click();
  await save.click();
  const endings=await page.evaluate(() => window.__clipTest.store.getState().sequencer.clipArrangement.lanes[0].clips.map(c=>c.length/20160));
  if(JSON.stringify(endings)!==JSON.stringify([12,8,4])) throw Error('Expected the selected two nested placements to share a variation');
  return {repeatHandle:true,cancel:true,rangeVariation:true,undo:true,nestedRange:true};
}
