import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { generateWiki, syncWiki } from './sync_github_wiki.mjs';
import { contents, loadManual, navigation } from './manual.mjs';

function fixture(t) {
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
  for (const file of ['manual.md', 'z.md', 'sub/a_page.md']) {
    fs.writeFileSync(path.join(docs, file), '# ' + path.basename(file, '.md'));
  }
  const manual = loadManual(docs);
  for (const entry of manual.entries) {
    const nav = navigation(manual, entry);
    const body = entry.children.length ? contents(entry) : [
      '## Details', '[top](../manual.md#manual)', '[here](#details)',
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
  assert.deepEqual(files.get('_Sidebar.md').trim().split('\n').slice(1), [
    '- [manual](' + wiki + 'Home)', '  - [z](' + wiki + 'Z)', '    - [a_page](' + wiki + 'A-Page)'
  ]);
  const page = files.get('A-Page.md');
  assert.ok(page.includes('[Up](' + wiki + 'Z) | [Previous](' + wiki + 'Z)'));
  assert.ok(page.includes('[top](' + wiki + 'Home#manual)'));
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
