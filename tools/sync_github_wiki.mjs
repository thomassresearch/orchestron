import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadManual, validateManual } from './manual.mjs';

const marker = '<!-- Generated from documentation/ by sync_github_wiki.mjs -->';
const inventory = '.orchestron-wiki.json';
const assetDir = 'orchestron-screenshots';

function pageName(entry, rootName) {
  if (!entry.parent) return rootName;
  return path.basename(entry.file, '.md').split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('-');
}

function rewrite(markdown, resolve) {
  let fence;
  return markdown.split('\n').map(line => {
    const boundary = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (boundary && boundary[1].startsWith(fence) && !boundary[2].trim()) fence = null;
      return line;
    }
    if (boundary) {
      fence = boundary[1];
      return line;
    }
    // Skip inline code. Match the destination separately to retain titles and HTML attributes.
    return line.replace(/(`+).*?\1|(!?\[[^\]\n]*\]\(<?)([^\s)>]+)|(<(?:img|a)\b[^>]*?\b(?:src|href)=["'])([^"']+)/gi,
      (match, code, md, link, html, src) => code ? match : (md || html) + resolve(link || src));
  }).join('\n');
}

export function generateWiki(root, repository, ref) {
  const manual = loadManual(path.join(root, 'documentation'));
  if (!manual.guide) throw new Error('Missing Instrument and Effect Guide manifest');
  const books = [
    { book: manual, name: 'User-Manual', pdf: 'user_documentation.pdf',
      description: 'Build an instrument, arrange a song and perform it in Orchestron.' },
    { book: manual.guide, name: 'Instrument-and-Effect-Guide', pdf: 'instrument_effect_guide.pdf',
      description: 'Choose a sound or processor, explore its controls and follow its signal through the graph.' }
  ];
  const base = path.dirname(manual.root);
  const github = 'https://github.com/' + repository;
  const wiki = github + '/wiki/';
  const pages = new Map();
  const names = new Set(['home', 'supplied']);
  const files = new Map();

  // Resolve both trees before rewriting links in either direction.
  for (const { book, name: rootName } of books) {
    validateManual(book);
    for (const entry of book.entries) {
      const name = pageName(entry, rootName);
      if (!/^[a-z0-9-]+$/i.test(name) || names.has(name.toLowerCase())) {
        throw new Error('Invalid or duplicate Wiki name: ' + name);
      }
      names.add(name.toLowerCase());
      pages.set(entry.file, { entry, name, url: wiki + name });
    }
  }
  const title = entry => entry.parent ? entry.title : entry.title.replace(/^Orchestron /, '');
  const link = (entry, label = title(entry)) => `[${label}](${pages.get(entry.file).url})`;
  const home = [marker, '# Orchestron Documentation'];
  const sidebar = [marker, `**[Documentation home](${wiki}Home)**`];
  for (const { book, description, pdf } of books) {
    const tree = book.tree;
    const download = `[Download PDF](${github}/raw/${ref}/documentation/${pdf})`;
    home.push('## ' + title(tree), description, link(tree, 'Open ' + title(tree)) + ' · ' + download);
    const chapters = tree.children.map(child => {
      const index = child.children.find(entry => entry.indexOf);
      if (!index) return '- ' + link(child);
      const browse = `[Browse by category](${pages.get(child.file).url}#browse-by-category)`;
      home.push(link(child) + ' · ' + link(index));
      return `- ${link(child)}\n  - ${browse}\n  - ${link(index)}`;
    });
    sidebar.push('**' + link(tree) + '**', chapters.join('\n'));
  }
  files.set('Home.md', home.join('\n\n') + '\n');
  files.set('_Sidebar.md', sidebar.join('\n\n') + '\n');
  // Keep the former combined manual's Supplied page reachable from bookmarks.
  files.set('Supplied.md', [marker, `[Home](${wiki}Home)`, '# Supplied Instruments and Effects',
    'Open the ' + link(manual.guide.tree) + ' to explore the supplied sounds and processors.',
    ...manual.guide.tree.children.map(child => link(child))].join('\n\n') + '\n');

  for (const { entry, name } of pages.values()) {
    const trail = [title(entry)];
    for (let parent = entry.parent; parent; parent = parent.parent) trail.unshift(link(parent));
    trail.unshift(`[Home](${wiki}Home)`);
    const body = rewrite(entry.markdown, target => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) return target;
      const raw = target.split(/[?#]/, 1)[0];
      const file = path.resolve(path.dirname(entry.file), decodeURIComponent(raw));
      const tail = target.slice(raw.length);
      if (pages.has(file)) return pages.get(file).url + tail;
      const relative = path.relative(base, file);
      if (!fs.realpathSync(file).startsWith(base + path.sep) || relative.startsWith('../')) {
        throw new Error('Outside repository: ' + target);
      }
      if (relative.startsWith('screenshots/')) {
        const asset = assetDir + '/' + relative.slice('screenshots/'.length);
        if (!files.has(asset)) files.set(asset, fs.readFileSync(file));
        return 'https://raw.githubusercontent.com/wiki/' + repository + '/' +
          asset.split('/').map(encodeURIComponent).join('/') + tail;
      }
      const kind = fs.statSync(file).isDirectory() ? 'tree' : 'blob';
      return [github, kind, ref, ...relative.split('/').map(encodeURIComponent)].join('/') + tail;
    });
    files.set(name + '.md', marker + '\n\n' + trail.join(' › ') + '\n\n' + body);
  }
  return files;
}

// Only prune files owned by the previous export. Never follow Wiki symlinks.
export function syncWiki(directory, files) {
  const root = fs.realpathSync(directory);
  const manifest = path.join(root, inventory);
  if (fs.lstatSync(manifest, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Unsafe inventory');
  const firstSync = !fs.existsSync(manifest);
  const previous = new Set(!firstSync ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : []);
  for (const name of new Set([...previous, ...files.keys()])) {
    if (!/^(?:[A-Za-z0-9-]+|_Sidebar)\.md$/.test(name) &&
        !/^orchestron-screenshots\/(?:[\w -]+\/)*[\w .-]+\.(?:png|jpe?g|webp|gif|svg)$/i.test(name)) {
      throw new Error('Unsafe Wiki path: ' + name);
    }
    let file = root;
    for (const part of name.split('/')) {
      file = path.join(file, part);
      if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Unsafe Wiki link: ' + name);
    }
    if (!fs.existsSync(file)) continue;
    if (!previous.has(name)) {
      if (!firstSync || name !== 'Home.md') throw new Error('Unmanaged Wiki file: ' + name);
    }
    if (previous.has(name) && name.endsWith('.md') && !fs.readFileSync(file, 'utf8').startsWith(marker)) {
      throw new Error('Missing generated page marker: ' + name);
    }
  }
  for (const [name, data] of files) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  for (const name of previous) {
    if (!files.has(name)) fs.rmSync(path.join(root, name), { force: true });
  }
  fs.writeFileSync(manifest, JSON.stringify([...files.keys()].sort(), null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repository = process.env.GITHUB_REPOSITORY || 'thomassresearch/orchestron';
  const files = generateWiki('.', repository, 'main');
  syncWiki(process.argv[2], files);
  console.log('Generated ' + files.size + ' Wiki files');
}
