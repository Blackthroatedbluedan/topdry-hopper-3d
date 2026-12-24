/**
 * Capture DeJong / TopDry viewer screenshots with fixed cameras.
 * Usage: node scripts/capture_viewer_shots.mjs --base http://127.0.0.1:8765 --tag before
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((a, c, i, arr) => {
    if (c.startsWith('--')) a.push([c.slice(2), arr[i + 1] ?? true]);
    return a;
  }, []),
);

const base = args.base || 'http://127.0.0.1:8765';
const tag = args.tag || 'snap';
const only = args.only ? String(args.only).split(':') : null;
const outDir = '/opt/cursor/artifacts';
fs.mkdirSync(outDir, { recursive: true });

const views = {
  dejong: {
    path: '/dejong/index.html',
    shots: [
      { id: 'overview', preset: 'Overview' },
      {
        id: 'roof_closeup',
        manual: {
          // 48 ft bin B05 — visible in before/after
          target: { x: 112.4, y: 14.2, z: 77.8 },
          azDeg: -38,
          elDeg: 28,
          distFt: 95,
        },
      },
    ],
  },
  'topdry-swain': {
    path: '/topdry-swain/index.html',
    shots: [
      { id: 'overview', preset: 'Overview' },
      {
        id: 'roof_closeup',
        roofMeshName: /topdry_roof_30deg/,
      },
    ],
  },
};

function viewDir(azDeg, elDeg) {
  const az = (azDeg * Math.PI) / 180;
  const el = (elDeg * Math.PI) / 180;
  return {
    x: Math.cos(el) * Math.sin(az),
    y: Math.sin(el),
    z: Math.cos(el) * Math.cos(az),
  };
}

async function waitReady(page) {
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
  await page.waitForTimeout(800);
}

async function setRoofCloseup(page, nameRe) {
  await page.evaluate((pattern) => {
    const { api } = window.__viewer;
    const T = api.T;
    const re = new RegExp(pattern);
    const box = new T.Box3();
    api.content.updateMatrixWorld(true);
    api.content.traverse((o) => {
      if (o.isMesh && re.test(o.name || '')) {
        const b = new T.Box3().setFromObject(o);
        box.union(b);
      }
    });
    const target = box.getCenter(new T.Vector3());
    const size = box.getSize(new T.Vector3());
    const azDeg = -38;
    const elDeg = 28;
    const dir = new T.Vector3(
      Math.cos((elDeg * Math.PI) / 180) * Math.sin((azDeg * Math.PI) / 180),
      Math.sin((elDeg * Math.PI) / 180),
      Math.cos((elDeg * Math.PI) / 180) * Math.cos((azDeg * Math.PI) / 180),
    );
    const dist = Math.max(size.x, size.y, size.z) * 5.5;
    const pos = target.clone().add(dir.multiplyScalar(dist));
    api.camera.position.copy(pos);
    api.controls.target.copy(target);
    api.controls.update();
    api.renderer.render(api.scene, api.camera);
  }, nameRe.source);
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

async function applyPreset(page, name) {
  await page.evaluate((preset) => {
    window.__viewer.applyPreset(preset, true);
    window.__viewer.renderer.render(window.__viewer.scene, window.__viewer.camera);
  }, name);
}

const browser = await chromium.launch();
for (const [viewer, cfg] of Object.entries(views)) {
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'phone', width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    const url = `${base}${cfg.path}`;
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
    if (!resp || !resp.ok()) throw new Error(`Failed to load ${url}: ${resp?.status()}`);
    await waitReady(page);

    for (const shot of cfg.shots) {
      if (viewport.name === 'phone' && shot.id !== 'overview') continue;
      if (shot.preset) await applyPreset(page, shot.preset);
      else if (shot.roofMeshName) await setRoofCloseup(page, shot.roofMeshName);
      else if (shot.manual) await setManualCamera(page, shot.manual);
      await page.waitForTimeout(400);
      const file = path.join(outDir, `${viewer}_${shot.id}_${viewport.name}_${tag}.png`);
      await page.screenshot({ path: file, type: 'png' });
      console.log('wrote', file);
    }
    await page.close();
  }
}
await browser.close();