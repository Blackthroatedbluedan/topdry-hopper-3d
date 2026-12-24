// REV 3 procedural ribbed bin roof sheets (ported from bin_roof_sheets/rev3/roofSheets3.js)
(function (global) {
  'use strict';

  const RIB_HALF = [
    [0.0, 3.0],
    [0.55, 3.0],
    [0.8, 2.25],
    [1.05, 2.25],
    [1.25, 1.5],
    [1.5, 1.5],
    [1.7, 0.75],
    [1.95, 0.75],
    [2.15, 0.0],
  ];
  const CREASE = { heightIn: 0.75, halfWidthIn: 1.5 };
  const EAVE = { overhangIn: 6.0, lipIn: 2.5 };
  const MAX_FEATURE_FRACTION = 0.72;

  function roofPanelCount(diameterFt) {
    return Math.max(6, Math.round(diameterFt));
  }

  function buildBinRoofSheetsGeometry(params) {
    const THREE = global.THREE;
    const {
      diameterFt,
      peakDiameterFt,
      pitchDeg,
      ribHalf = RIB_HALF,
      crease = CREASE,
      eave = EAVE,
      useCrease = true,
      flattenPeakRing = false,
      skipPeakEndCaps = false,
    } = params;

    const R = diameterFt / 2;
    const rp = Math.min(peakDiameterFt / 2, R * 0.9);
    const N = roofPanelCount(diameterFt);
    const t = Math.tan((pitchDeg * Math.PI) / 180);
    const c = Math.cos((pitchDeg * Math.PI) / 180);
    const ov = eave.overhangIn / 12;
    const lip = eave.lipIn / 12;
    const Re = R + ov;

    const yAt = (r) => (R - r) * t;

    const ribBaseIn = 2 * ribHalf[ribHalf.length - 1][0];
    const featIn = ribBaseIn + (useCrease ? 2 * crease.halfWidthIn : 0);
    const pitchAt = (r) => (2 * Math.PI * r) / N;
    const scale = (r) => Math.min(1, (MAX_FEATURE_FRACTION * pitchAt(r) * 12) / featIn);

    const profile2 = (r) => {
      const s = scale(r);
      const pitchIn = pitchAt(r) * 12;
      const hw = pitchIn / 2;
      let ribH = 1;
      // Flatten only at the peak ring (under collar/lid), not along the whole slope.
      if (flattenPeakRing && Math.abs(r - rp) < 1e-4) ribH = 0;
      const pts = [];
      for (const [x, h] of ribHalf) pts.push([-hw + x * s, h * ribH]);
      if (useCrease) {
        const cw = crease.halfWidthIn * s * (ribH > 0 ? 1 : 0);
        pts.push([-cw, 0]);
        pts.push([0, crease.heightIn * ribH]);
        pts.push([cw, 0]);
      }
      const lh = ribHalf.map(([x, h]) => [hw - x * s, h * ribH]).reverse();
      for (const p of lh) pts.push(p);
      return pts;
    };

    const radii = [Re];
    if (Re > R + 1e-6) radii.push(R);
    const steps = 8;
    for (let i = 1; i <= steps; i++) radii.push(R - ((R - rp) * i) / steps);

    const pos = [];
    const tri = (a, b, c2) => {
      pos.push(...a, ...b, ...c2);
    };
    const P = (r, k, j, prof) => {
      const pitchAng = (2 * Math.PI) / N;
      const a = pitchAng * k + prof[j][0] / 12 / r + pitchAng / 2;
      return [r * Math.cos(a), yAt(r) + prof[j][1] / 12 / c, r * Math.sin(a)];
    };

    for (let k = 0; k < N; k++) {
      for (let i = 0; i < radii.length - 1; i++) {
        const r0 = radii[i];
        const r1 = radii[i + 1];
        const p0 = profile2(r0);
        const p1 = profile2(r1);
        for (let j = 0; j < p0.length - 1; j++) {
          const a = P(r0, k, j, p0);
          const b = P(r0, k, j + 1, p0);
          const c2 = P(r1, k, j + 1, p1);
          const d = P(r1, k, j, p1);
          tri(a, d, b);
          tri(b, d, c2);
        }
      }
      const pE = profile2(Re);
      for (let j = 0; j < pE.length - 1; j++) {
        const a = P(Re, k, j, pE);
        const b = P(Re, k, j + 1, pE);
        const a2 = [a[0], a[1] - lip, a[2]];
        const b2 = [b[0], b[1] - lip, b[2]];
        tri(a, a2, b);
        tri(b, a2, b2);
      }
    }

    const peakCaps = skipPeakEndCaps ? [[Re, -lip]] : [[rp, 0], [Re, -lip]];
    for (const [rr, dy] of peakCaps) {
      const pr = profile2(rr);
      for (let k = 0; k < N; k++) {
        const pts = pr.map((_, j) => {
          const p = P(rr, k, j, pr);
          return [p[0], p[1] + dy, p[2]];
        });
        for (let j = 0; j < pts.length - 1; j++) {
          if (Math.abs(pr[j][1]) < 1e-9 && Math.abs(pr[j + 1][1]) < 1e-9) continue;
          const base0 = [pts[j][0], pts[j][1] - pr[j][1] / 12 / c, pts[j][2]];
          const base1 = [pts[j + 1][0], pts[j + 1][1] - pr[j + 1][1] / 12 / c, pts[j + 1][2]];
          tri(base0, pts[j], base1);
          tri(base1, pts[j], pts[j + 1]);
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.userData = { panels: N, scaleAtPeak: scale(rp) };
    return g;
  }

  /** Per-triangle normals so rib steps and centre bends stay hard (flat shading). */
  function hardenNormals(geometry) {
    const THREE = global.THREE;
    const pos = geometry.attributes.position;
    const norm = new Float32Array(pos.count * 3);
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const pC = new THREE.Vector3();
    const cb = new THREE.Vector3();
    const ab = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      pA.fromBufferAttribute(pos, i);
      pB.fromBufferAttribute(pos, i + 1);
      pC.fromBufferAttribute(pos, i + 2);
      cb.subVectors(pC, pB);
      ab.subVectors(pA, pB);
      cb.cross(ab).normalize();
      for (let v = 0; v < 3; v++) {
        norm[(i + v) * 3] = cb.x;
        norm[(i + v) * 3 + 1] = cb.y;
        norm[(i + v) * 3 + 2] = cb.z;
      }
    }
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geometry.computeBoundingBox();
  }

  function pitchDegFromRise(diameterFt, peakDiameterFt, riseFt) {
    const R = diameterFt / 2;
    const rp = Math.min(peakDiameterFt / 2, R * 0.9);
    const run = Math.max(R - rp, 0.01);
    return (Math.atan(riseFt / run) * 180) / Math.PI;
  }

  const FT_TO_M = 0.3048;

  function findByName(root, name) {
    let found = null;
    root.traverse((o) => {
      if (o.name === name) found = o;
    });
    return found;
  }

  /** Half of the horizontal extent of a world-space AABB (about its own centre, not the origin). */
  function horizRadius(box) {
    const rx = (box.max.x - box.min.x) / 2;
    const rz = (box.max.z - box.min.z) / 2;
    return Math.max(rx, rz);
  }

  /**
   * Hide a baked roof mesh and attach a REV 3 roof fitted to the old roof + peak hardware (GLB scenes in metres).
   * options: { searchRoot, collarName, lidName }
   */
  function replaceBakedRoofMesh(T, mesh, params, options = {}) {
    const RS = global.KLFS_ROOF_SHEETS;
    const searchRoot = options.searchRoot || mesh.parent;
    const collar = options.collarName ? findByName(searchRoot, options.collarName) : null;
    const lid = options.lidName ? findByName(searchRoot, options.lidName) : null;

    mesh.updateWorldMatrix(true, true);
    const box0 = new T.Box3().setFromObject(mesh);
    const cx = (box0.min.x + box0.max.x) / 2;
    const cz = (box0.min.z + box0.max.z) / 2;

    const eave = params.eave || EAVE;
    const eaveY = box0.min.y + (eave.lipIn / 12) * FT_TO_M;

    let peakY = box0.max.y;
    if (collar) {
      collar.updateWorldMatrix(true, true);
      peakY = new T.Box3().setFromObject(collar).min.y;
    } else if (lid) {
      lid.updateWorldMatrix(true, true);
      peakY = new T.Box3().setFromObject(lid).min.y;
    }

    const Re_m = horizRadius(box0);
    const ovFt = eave.overhangIn / 12;
    const diameterFt = params.diameterFt || Math.max(6, 2 * (Re_m / FT_TO_M - ovFt));

    let peakDiameterFt = params.peakDiameterFt || 3;
    if (collar) {
      const cb = new T.Box3().setFromObject(collar);
      peakDiameterFt = Math.max(1, (2 * horizRadius(cb)) / FT_TO_M);
    } else if (lid) {
      const lb = new T.Box3().setFromObject(lid);
      peakDiameterFt = Math.max(1, (2 * horizRadius(lb)) / FT_TO_M);
    }

    const riseFt = Math.max(0.5, (peakY - eaveY) / FT_TO_M);
    const pitchDeg = pitchDegFromRise(diameterFt, peakDiameterFt, riseFt);

    mesh.visible = false;

    const sealPeak = options.sealPeak !== false;
    const geo = RS.buildBinRoofSheetsGeometry({
      ...params,
      diameterFt,
      peakDiameterFt,
      pitchDeg,
      eave,
      flattenPeakRing: sealPeak,
      skipPeakEndCaps: sealPeak,
    });
    RS.hardenNormals(geo);
    geo.scale(FT_TO_M, FT_TO_M, FT_TO_M);

    const rm = new T.Mesh(geo, mesh.material);
    rm.name = mesh.name + '_rev3';
    rm.castShadow = true;
    rm.receiveShadow = true;
    mesh.parent.add(rm);
    rm.position.set(cx, eaveY, cz);

    rm.updateWorldMatrix(true, true);
    const box1 = new T.Box3().setFromObject(rm);
    rm.position.y += peakY - box1.max.y;

    return rm;
  }

  global.KLFS_ROOF_SHEETS = {
    RIB_HALF,
    CREASE,
    EAVE,
    roofPanelCount,
    buildBinRoofSheetsGeometry,
    hardenNormals,
    pitchDegFromRise,
    replaceBakedRoofMesh,
    FT_TO_M,
  };
})(typeof window !== 'undefined' ? window : globalThis);