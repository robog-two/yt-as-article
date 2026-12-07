const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const DIRS = ['fonts', 'icons'];
const TARGETS = {
  chrome: { manifest: 'manifest.json', zip: true },
  firefox: { manifest: 'manifest.firefox.json', zip: false },
};

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

function collectFiles(m, manifestName) {
  const files = new Set();
  for (const cs of m.content_scripts || []) {
    for (const f of [...(cs.js || []), ...(cs.css || [])]) files.add(f);
  }
  const bg = m.background || {};
  if (bg.service_worker) files.add(bg.service_worker);
  for (const f of bg.scripts || []) files.add(f);
  if (bg.service_worker) {
    const src = fs.readFileSync(path.join(ROOT, bg.service_worker), 'utf8');
    for (const call of src.matchAll(/importScripts\(([^)]*)\)/g)) {
      for (const s of call[1].matchAll(/['"]([^'"]+)['"]/g)) files.add(s[1]);
    }
  }
  const action = m.action || m.browser_action || {};
  if (action.default_popup) {
    files.add(action.default_popup);
    const html = fs.readFileSync(path.join(ROOT, action.default_popup), 'utf8');
    for (const t of html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)=["']([^"']+)["']/gi)) {
      if (!/^(https?:)?\/\//.test(t[1])) files.add(t[1]);
    }
  }
  for (const icons of [m.icons, action.default_icons, action.default_icon]) {
    if (icons && typeof icons === 'object') Object.values(icons).forEach((f) => files.add(f));
  }
  const missing = [...files].filter((f) => !fs.existsSync(path.join(ROOT, f)));
  if (missing.length) {
    throw new Error(`${manifestName} references missing files: ${missing.join(', ')}`);
  }
  return files;
}

function checkVersions() {
  const v = {
    'manifest.json': readJson('manifest.json').version,
    'manifest.firefox.json': readJson('manifest.firefox.json').version,
    'package.json': readJson('package.json').version,
  };
  if (new Set(Object.values(v)).size !== 1) {
    throw new Error(`version mismatch: ${JSON.stringify(v)}`);
  }
  return v['package.json'];
}

function copyInto(out, rel) {
  const dest = path.join(out, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(ROOT, rel), dest);
}

function build(target) {
  const { manifest, zip } = TARGETS[target];
  const m = readJson(manifest);
  const files = collectFiles(m, manifest);
  const out = path.join(DIST, target);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  for (const f of files) copyInto(out, f);
  for (const d of DIRS) fs.cpSync(path.join(ROOT, d), path.join(out, d), { recursive: true });
  fs.copyFileSync(path.join(ROOT, manifest), path.join(out, 'manifest.json'));

  console.log(`[build] ${target}: ${files.size} referenced files + ${DIRS.join(', ')} -> dist/${target}`);

  if (zip) {
    const zipPath = path.join(DIST, `yt-as-article-${target}.zip`);
    fs.rmSync(zipPath, { force: true });
    const r = spawnSync('zip', ['-r', '-q', '-X', zipPath, '.'], { cwd: out, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('zip failed');
    console.log(`[build] wrote dist/${path.basename(zipPath)}`);
  }
}

const arg = process.argv[2] || 'all';
const targets = arg === 'all' ? Object.keys(TARGETS) : [arg];
try {
  if (!targets.every((t) => TARGETS[t])) throw new Error(`usage: build.js chrome|firefox|all (got "${arg}")`);
  console.log(`[build] version ${checkVersions()}`);
  targets.forEach(build);
} catch (e) {
  console.error(`[build] FAILED: ${e.message}`);
  process.exit(1);
}
