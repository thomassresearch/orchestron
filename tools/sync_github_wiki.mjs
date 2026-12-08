import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadManual, validateManual } from './manual.mjs';

const marker = '<!-- Generated from documentation/ by sync_github_wiki.mjs -->';
const inventory = '.orchestron-wiki.json';
const assetDir = 'orchestron-screenshots';

function pageName(entry) {
  if (!entry.parent) return 'Home';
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
  validateManual(manual);
  const base = path.dirname(manual.root);
  const github = 'https://github.com/' + repository;
  const pages = new Map();
  const names = new Set();
  const files = new Map();
  const sidebar = [];
  for (const entry of manual.entries) {
    const name = pageName(entry);
    if (!/^[a-z0-9-]+$/i.test(name) || names.has(name.toLowerCase())) {
      throw new Error('Invalid or duplicate Wiki name: ' + name);
    }
    names.add(name.toLowerCase());
    const url = github + '/wiki/' + name;
    pages.set(entry.file, { name, url });
    sidebar.push('  '.repeat(entry.depth) + '- [' + entry.title + '](' + url + ')');
  }
  files.set('_Sidebar.md', marker + '\n' + sidebar.join('\n') + '\n');
  for (const entry of manual.entries) {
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
    files.set(pages.get(entry.file).name + '.md', marker + '\n' + body);
  }
  return files;
}

// Only prune files owned by the previous export. Never follow Wiki symlinks.
export function syncWiki(directory, files) {
  const root = fs.realpathSync(directory);
  const manifest = path.join(root, inventory);
  if (fs.lstatSync(manifest, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Unsafe inventory');
  const previous = new Set(fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : []);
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
      const placeholder = name === 'Home.md' && fs.readFileSync(file, 'utf8').trim() === '# Orchestron';
      if (!placeholder) throw new Error('Unmanaged Wiki file: ' + name);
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
