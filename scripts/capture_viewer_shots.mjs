/**
 * Slice 3 viewer screenshots. The HTTP server MUST serve the intended git checkout.
 *
 *   # before (main worktree):
 *   cd /path/to/main && python3 -m http.server 8766 --bind 127.0.0.1
 *   node scripts/capture_viewer_shots.mjs --base http://127.0.0.1:8766 --tag before --expect-rev3 false
 *
 *   # after (feature branch):
 *   cd /path/to/branch && python3 -m http.server 8765 --bind 127.0.0.1
 *   node scripts/capture_viewer_shots.mjs --base http://127.0.0.1:8765 --tag after --expect-rev3 true
 */
import { chromium } from 'playwright';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i++;
    }
  }
}

const base = args.base || 'http://127.0.0.1:8765';
const tag = args.tag || 'snap';
const expectRev3 = args['expect-rev3'] === 'true' || args['expect-rev3'] === true;
const outDir = '/opt/cursor/artifacts';
fs.mkdirSync(outDir, { recursive: true });

const shots = [
  {
    viewer: 'dejong',
    path: '/dejong/index.html',
    id: 'overview',
    preset: 'Overview',
  },
  {
    viewer: 'dejong',
    path: '/dejong/index.html',
    id: 'b05_roof_closeup',
    manual: { target: { x: 112.4, y: 14.2, z: 77.8 }, azDeg: -38, elDeg: 28, distFt: 95 },
  },
  {
    viewer: 'topdry-swain',
    path: '/topdry-swain/index.html',
    id: 'overview',
    preset: 'Overview',
  },
  {
    viewer: 'topdry-swain',
    path: '/topdry-swain/index.html',
    id: 'topdry_peak_closeup',
    meshNames: ['topdry_roof_30deg_rev3', 'topdry_roof_30deg', 'topdry_peak_collar', 'topdry_peak_lid'],
  },
  {
    viewer: 'topdry-swain',
    path: '/topdry-swain/index.html',
    id: 'hopper_peak_closeup',
    meshNames: ['hopper_bin_roof_30deg_rev3', 'hopper_bin_roof_30deg', 'hopper_bin_roof_lid'],
  },
];

function md5(file) {
  return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
}

async function waitReady(page) {
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
  await page.waitForTimeout(600);
}

async function assertRev3State(page) {
  const state = await page.evaluate(() => {
    const hasApi = !!window.KLFS_ROOF_SHEETS;
    let rev3Named = 0;
    let panelMeshes = 0;
    let smoothVisible = 0;
    window.__viewer?.scene?.traverse?.((o) => {
      if (!o.isMesh) return;
      if (o.name && /_rev3$/.test(o.name)) rev3Named++;
      if (o.geometry?.userData?.panels) panelMeshes++;
      if (/roof_30deg$/.test(o.name || '') && o.visible) smoothVisible++;
    });
    return { hasApi, rev3Named, panelMeshes, smoothVisible };
  });
  if (expectRev3) {
    const ok = state.hasApi && (state.rev3Named > 0 || state.panelMeshes > 0);
    if (!ok) {
      throw new Error(`Expected REV3 roofs on ${page.url()} but got ${JSON.stringify(state)}`);
    }
  } else if (state.hasApi || state.rev3Named > 0 || state.panelMeshes > 0) {
    throw new Error(`Expected smooth/main roofs on ${page.url()} but got ${JSON.stringify(state)}`);
  }
}

async function applyPreset(page, name) {
  await page.evaluate((preset) => {
    window.__viewer.applyPreset(preset, true);
    window.__viewer.renderer.render(window.__viewer.scene, window.__viewer.camera);
  }, name);
}

async function setManualCamera(page, manual) {
  await page.evaluate((m) => {
    const { api } = window.__viewer;
    const T = api.T;
    const dir = new T.Vector3(
      Math.cos((m.elDeg * Math.PI) / 180) * Math.sin((m.azDeg * Math.PI) / 180),
      Math.sin((m.elDeg * Math.PI) / 180),
      Math.cos((m.elDeg * Math.PI) / 180) * Math.cos((m.azDeg * Math.PI) / 180),
    );
    const target = new T.Vector3(m.target.x, m.target.z, -m.target.y);
    const pos = target.clone().add(dir.multiplyScalar(m.distFt));
    api.camera.position.copy(pos);
    api.controls.target.copy(target);
    api.controls.update();
    api.renderer.render(api.scene, api.camera);
  }, manual);
}

async function setMeshCloseup(page, names) {
  await page.evaluate((meshNames) => {
    const { api } = window.__viewer;
    const T = api.T;
    const box = new T.Box3();
    api.content.updateMatrixWorld(true);
    api.content.traverse((o) => {
      if (!o.isMesh || !meshNames.includes(o.name)) return;
      if (o.name.endsWith('_30deg') && !o.visible) return;
      box.union(new T.Box3().setFromObject(o));
    });
    const target = box.getCenter(new T.Vector3());
    const size = box.getSize(new T.Vector3());
    const azDeg = 48;
    const elDeg = 26;
    const dir = new T.Vector3(
      Math.cos((elDeg * Math.PI) / 180) * Math.sin((azDeg * Math.PI) / 180),
      Math.sin((elDeg * Math.PI) / 180),
      Math.cos((elDeg * Math.PI) / 180) * Math.cos((azDeg * Math.PI) / 180),
    );
    const dist = Math.max(size.x, size.y, size.z) * 3.8;
    const pos = target.clone().add(dir.multiplyScalar(dist));
    api.camera.position.copy(pos);
    api.controls.target.copy(target);
    api.controls.update();
    api.renderer.render(api.scene, api.camera);
  }, names);
}

const written = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

let currentPath = null;
for (const shot of shots) {
  if (shot.path !== currentPath) {
    currentPath = shot.path;
    const url = `${base}${shot.path}`;
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
    if (!resp?.ok()) throw new Error(`Failed to load ${url}: ${resp?.status()}`);
    await waitReady(page);
    await assertRev3State(page);
  }

  if (shot.preset) await applyPreset(page, shot.preset);
  else if (shot.manual) await setManualCamera(page, shot.manual);
  else if (shot.meshNames) await setMeshCloseup(page, shot.meshNames);

  await page.waitForTimeout(400);
  const file = path.join(outDir, `${shot.viewer}_${shot.id}_${tag}.png`);
  await page.screenshot({ path: file, type: 'png' });
  written.push(file);
  console.log('wrote', file);
}

await browser.close();

console.log('\n--- byte comparison (before vs after) ---');
for (const f of written) {
  const afterName = f.replace(`_${tag}.png`, '_after.png');
  const beforeName = f.replace(`_${tag}.png`, '_before.png');
  const compare = tag === 'after' ? beforeName : afterName;
  if (!fs.existsSync(compare)) {
    console.log(path.basename(f), 'no pair yet');
    continue;
  }
  const a = md5(f);
  const b = md5(compare);
  console.log(path.basename(f), a === b ? 'IDENTICAL (bad)' : 'DIFFERS', a.slice(0, 8), b.slice(0, 8));
}