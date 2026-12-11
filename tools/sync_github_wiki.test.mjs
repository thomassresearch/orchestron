import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { generateWiki, syncWiki } from './sync_github_wiki.mjs';
import { contents, loadManual, navigation } from './manual.mjs';

test('both manuals share a Wiki but keep separate reading sequences', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const manual = loadManual(path.join(root, 'documentation'));
  const files = generateWiki(root, 'owner/repo', 'main');
  const wiki = 'https://github.com/owner/repo/wiki/';
  const home = files.get('Home.md');
  const sidebar = files.get('_Sidebar.md');
  const seen = new Set(['Home.md', '_Sidebar.md', 'Supplied.md']);
  for (const [book, rootName] of [[manual, 'User-Manual'], [manual.guide, 'Instrument-and-Effect-Guide']]) {
    const urls = book.entries.map(entry => wiki + (entry.parent
      ? path.basename(entry.path, '.md').replace(/(^|_)(.)/g, (_, sep, c) => (sep && '-') + c.toUpperCase())
      : rootName));
    assert.ok(home.includes('](' + urls[0] + ')'));
    for (const [index, entry] of book.entries.entries()) {
      const file = urls[index].slice(wiki.length) + '.md';
      seen.add(file);
      const page = files.get(file);
      assert.ok(page.includes('[Home](' + wiki + 'Home)'));
      assert.equal(sidebar.includes('](' + urls[index] + ')'), entry.depth <= 1 || !!entry.indexOf, file);
      const nav = page.split('\n').filter(line => line.startsWith('**Navigation:**'));
      const expected = [
        entry.parent && '[Up](' + urls[book.entries.indexOf(entry.parent)] + ')',
        index > 0 && '[Previous](' + urls[index - 1] + ')',
        index + 1 < urls.length && '[Next](' + urls[index + 1] + ')',
        entry.index && '[' + entry.index.title + '](' + urls[book.entries.indexOf(entry.index)] + ')'
      ].filter(Boolean).join(' | ');
      assert.deepEqual(nav, Array(2).fill('**Navigation:** ' + expected), file);
    }
  }
  assert.deepEqual(new Set([...files.keys()].filter(name => name.endsWith('.md'))), seen);
  assert.ok(!home.includes('**Navigation:**'));
  for (const pdf of ['user_documentation.pdf', 'instrument_effect_guide.pdf']) {
    assert.ok(home.includes('https://github.com/owner/repo/raw/main/documentation/' + pdf));
    assert.ok(fs.existsSync(path.join(root, 'documentation', pdf)));
  }
  assert.match(files.get('Supplied.md'), /wiki\/Instrument-and-Effect-Guide\)/);
  assert.match(files.get('User-Manual.md'), /wiki\/Instrument-and-Effect-Guide\)/);
  assert.match(files.get('Instrument-and-Effect-Guide.md'), /wiki\/User-Manual\)/);
  assert.match(files.get('Almost-Dx7.md'), /\[Instrument and Effect Guide\].* › \[Supplied Instruments\].* › \[Keys and Pianos\].* › Almost DX7/);
  for (const [section, index] of [['Instruments', 'Instrument-Index'], ['Standard-Effects', 'Effect-Index']]) {
    assert.ok(sidebar.includes(wiki + section + '#browse-by-category)'));
    assert.ok(home.includes(wiki + index + ')'));
    assert.ok(files.get(section + '.md').includes('## Browse by category'));
  }
  assert.ok(files.get('Instrument-Index.md').includes(wiki + 'Tenor-Saxophone)'));
  assert.ok(files.get('Bass.md').includes(wiki + 'Minimoog-Monophonic)'));
  assert.ok(files.get('Effect-Index.md').includes(wiki + 'Ducker)'));
  assert.match(files.get('Supplied-Workflows.md'), /wiki\/Audio-Mixer-And-Routing/);
  assert.ok(files.has('orchestron-screenshots/supplied/almost_dx7_graph.png'));
});

function fixture(t, sound = 'sound.md') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const docs = path.join(root, 'documentation');
  fs.mkdirSync(path.join(docs, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(root, 'screenshots'));
  fs.writeFileSync(path.join(root, 'screenshots', 'a.png'), 'image');
  fs.writeFileSync(path.join(root, 'README.md'), '# About');
  fs.writeFileSync(path.join(docs, 'manual.json'), JSON.stringify({
    version: 1, excluded: [], root: { path: 'manual.md', children: [
      { path: 'z.md', children: [{ path: 'sub/a_page.md' }] }
    ] }
  }));
  fs.mkdirSync(path.join(docs, 'supplied'));
  fs.writeFileSync(path.join(docs, 'supplied/manual.json'), JSON.stringify({
    version: 1, excluded: [], root: { path: 'supplied/guide.md', children: [{ path: 'supplied/' + sound }] }
  }));
  for (const file of ['manual.md', 'z.md', 'sub/a_page.md', 'supplied/guide.md', 'supplied/' + sound]) {
    fs.writeFileSync(path.join(docs, file), '# ' + path.basename(file, '.md'));
  }
  const manual = loadManual(docs);
  for (const book of [manual, manual.guide]) for (const entry of book.entries) {
    const nav = navigation(book, entry);
    const body = entry.children.length ? contents(entry) : [
      '## Details', '[top](../manual.md#manual)', '[here](#details)', '[sound](../supplied/' + sound + '#details)',
      '[repo](../../README.md#about)', '[web](https://example.com)',
      '![picture](../../screenshots/a.png)', '<img src="../../screenshots/a.png" width="40">',
      '`[code](../z.md)`', '~~~', '[code](../z.md)', '~~~'
    ].join('\n');
    fs.writeFileSync(entry.file, [entry.markdown, nav, body, nav].join('\n\n'));
  }
  return root;
}

test('manifest order, navigation, fragments, repo links, images and code', t => {
  const root = fixture(t);
  const files = generateWiki(root, 'owner/repo', 'main');
  const wiki = 'https://github.com/owner/repo/wiki/';
  assert.ok(!files.get('_Sidebar.md').includes('A-Page'));
  const page = files.get('A-Page.md');
  assert.ok(page.includes('[Up](' + wiki + 'Z) | [Previous](' + wiki + 'Z)'));
  assert.ok(page.includes('[top](' + wiki + 'User-Manual#manual)'));
  assert.ok(page.includes('[sound](' + wiki + 'Sound#details)'));
  assert.ok(files.get('Sound.md').includes('[top](' + wiki + 'User-Manual#manual)'));
  assert.equal([...files.keys()].filter(name => name.startsWith('orchestron-screenshots/')).length, 1);
  assert.ok(page.includes('[here](#details)'));
  assert.ok(page.includes('[repo](https://github.com/owner/repo/blob/main/README.md#about)'));
  assert.ok(page.includes('[web](https://example.com)'));
  const image = 'https://raw.githubusercontent.com/wiki/owner/repo/orchestron-screenshots/a.png';
  assert.ok(page.includes('![picture](' + image + ')'));
  assert.ok(page.includes('<img src="' + image + '" width="40">'));
  assert.equal(files.get('orchestron-screenshots/a.png').toString(), 'image');
  assert.equal(page.split('[code](../z.md)').length, 3);
  fs.unlinkSync(path.join(root, 'screenshots/a.png'));
  assert.throws(() => generateWiki(root, 'owner/repo', 'main'), /missing local target/);
});

test('a missing guide stops publication before pruning any pages', t => {
  const root = fixture(t);
  fs.rmSync(path.join(root, 'documentation/supplied'), { recursive: true });
  assert.throws(() => generateWiki(root, 'owner/repo', 'main'), /Missing Instrument and Effect Guide/);
});

test('page names are reserved across both books and generated pages', t => {
  for (const name of ['Z', 'home', 'supplied', 'user_manual', 'instrument_and_effect_guide']) {
    const root = fixture(t, name + '.md');
    assert.throws(() => generateWiki(root, 'owner/repo', 'main'), /duplicate Wiki name/);
  }
});

test('upgrade the combined manual and preserve both books on a second sync', t => {
  const root = fixture(t);
  const wiki = path.join(root, 'wiki');
  fs.mkdirSync(wiki);
  const files = generateWiki(root, 'owner/repo', 'main');
  syncWiki(wiki, new Map([
    ['Home.md', files.get('User-Manual.md')],
    ['Supplied.md', files.get('Instrument-and-Effect-Guide.md')],
    ['Retired.md', files.get('Z.md')]
  ]));
  fs.writeFileSync(path.join(wiki, 'Notes.md'), 'personal');
  syncWiki(wiki, files);
  const inventory = path.join(wiki, '.orchestron-wiki.json');
  const first = fs.readFileSync(inventory, 'utf8');
  syncWiki(wiki, generateWiki(root, 'owner/repo', 'main'));
  assert.equal(fs.readFileSync(inventory, 'utf8'), first);
  assert.deepEqual(JSON.parse(first), [...files.keys()].sort());
  assert.ok(!fs.existsSync(path.join(wiki, 'Retired.md')));
  assert.equal(fs.readFileSync(path.join(wiki, 'Notes.md'), 'utf8'), 'personal');
  for (const [name, data] of files) assert.deepEqual(fs.readFileSync(path.join(wiki, name)), Buffer.from(data));
});

test('repeat sync prunes only managed files and rejects collisions and symlinks', t => {
  const root = fixture(t);
  const wiki = path.join(root, 'wiki');
  fs.mkdirSync(wiki);
  const files = generateWiki(root, 'owner/repo', 'main');
  fs.writeFileSync(path.join(wiki, 'Notes.md'), 'personal');
  fs.writeFileSync(path.join(wiki, 'Home.md'), 'existing home');
  syncWiki(wiki, files);
  assert.equal(fs.readFileSync(path.join(wiki, 'Home.md'), 'utf8'), files.get('Home.md'));
  fs.writeFileSync(path.join(wiki, 'Home.md'), 'manual replacement');
  assert.throws(() => syncWiki(wiki, files), /Missing generated page marker: Home/);
  fs.writeFileSync(path.join(wiki, 'Home.md'), files.get('Home.md'));
  syncWiki(wiki, files);
  files.delete('A-Page.md');
  files.delete('orchestron-screenshots/a.png');
  syncWiki(wiki, files);
  assert.ok(!fs.existsSync(path.join(wiki, 'A-Page.md')));
  assert.ok(!fs.existsSync(path.join(wiki, 'orchestron-screenshots/a.png')));
  files.set('Notes.md', 'replacement');
  assert.throws(() => syncWiki(wiki, files), /Unmanaged/);
  assert.equal(fs.readFileSync(path.join(wiki, 'Notes.md'), 'utf8'), 'personal');
  fs.symlinkSync(root, path.join(wiki, 'Other.md'));
  assert.throws(() => syncWiki(wiki, new Map([['Other.md', 'bad']])), /Unsafe Wiki link/);
});
