import * as THREE from 'three';
import { CONFIG } from './config.js';

/**
 * Colossal Titan — V4 PLAYABLE ARTICULATED SCULPT
 *
 * - Preserves ALL V3 photorealistic sculpting:
 *   • Single continuous 64×48 fused anatomical torso (pelvis/glutes → waist →
 *     ribcage/lats/scapulae/pecs/abs/traps → neck, ZERO balloon spheres!)
 *   • Embedded low-relief warm bone-pink spine flush inside dorsal furrow
 *   • Arterial pink-brown surface-conforming fascia ribbons
 *   • MeshPhysicalMaterial w/ normalMap, roughnessMap, moist clearcoat, backlit SSS
 *   • Exact canon height 12.0 (60m) vs Wall 10.0 (50m)
 * - NEW V4 Socket-Pivoted Articulated Hierarchy (ZERO detached limbs at ANY pose!):
 *   • bodyRoot -> pelvisPivot -> torsoPivot -> headPivot / leftArmPivot / rightArmPivot
 *     (each with forearmPivot + hand + fistStrikePoint + dynamic steamAnchors)
 *   • pelvisPivot -> leftLegPivot / rightLegPivot -> shinPivot -> footPivot + footStrikePoint
 * - Live Action Engine: setAction('grip'|'idle'|'walk'|'sprint'|'punch'|'kick'|'steam', phase, opts)
 *   with automatic sole-ground clamping (planted feet stay flat on y = 0.0!).
 *
 * Exports buildColossalTitan(textures) -> {
 *   group, update(time), setAction(name, phase, options),
 *   getForwardDir(out), getImpactPoint(action, out), getEyeWorldPos(out),
 *   getSteamWorldAnchors(), steamAnchors, stats
 * }
 */

// ---------------------------------------------------------------------------
// Math & Smooth Sculpting Utilities
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function gauss(x, mu, sigma) {
  const d = (x - mu) / sigma;
  return Math.exp(-d * d);
}

function gauss2(a, b, muA, muB, sigA, sigB) {
  const da = (a - muA) / sigA;
  const db = (b - muB) / sigB;
  return Math.exp(-(da * da + db * db));
}

function wrapAngle(a) {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function sampleCurve(keys, y) {
  if (y <= keys[0][0]) return keys[0][1];
  const n = keys.length;
  if (y >= keys[n - 1][0]) return keys[n - 1][1];
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    if (y >= keys[i][0] && y <= keys[i + 1][0]) {
      idx = i;
      break;
    }
  }
  const p0 = keys[Math.max(0, idx - 1)];
  const p1 = keys[idx];
  const p2 = keys[idx + 1];
  const p3 = keys[Math.min(n - 1, idx + 2)];
  const h = Math.max(p2[0] - p1[0], 1e-5);
  const t = (y - p1[0]) / h;
  const m1 = ((p2[1] - p0[1]) / Math.max(p2[0] - p0[0], 1e-5)) * h;
  const m2 = ((p3[1] - p1[1]) / Math.max(p3[0] - p1[0], 1e-5)) * h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * p1[1] +
    (t3 - 2 * t2 + t) * m1 +
    (-2 * t3 + 3 * t2) * p2[1] +
    (t3 - t2) * m2
  );
}

// ---------------------------------------------------------------------------
// Analytical Torso Sculpt Field (Single Continuous Fused Body: y = 5.18 → 10.84)
// ---------------------------------------------------------------------------

const TORSO_RX_KEYS = [
  [5.18, 1.88],
  [5.58, 1.98],
  [5.98, 2.02],
  [6.42, 1.74],
  [6.82, 1.54],
  [7.35, 1.68],
  [7.95, 2.02],
  [8.55, 2.34],
  [9.12, 2.52],
  [9.56, 2.32],
  [9.92, 1.68],
  [10.22, 0.88],
  [10.52, 0.62],
  [10.84, 0.56],
];

const TORSO_RZ_KEYS = [
  [5.18, 1.02],
  [5.62, 1.10],
  [6.02, 1.16],
  [6.48, 1.03],
  [6.85, 0.94],
  [7.42, 1.05],
  [8.08, 1.22],
  [8.68, 1.32],
  [9.20, 1.28],
  [9.65, 1.06],
  [10.02, 0.84],
  [10.30, 0.64],
  [10.84, 0.56],
];

const TORSO_ZC_KEYS = [
  [5.18, 0.14],
  [6.02, 0.12],
  [6.95, 0.08],
  [8.20, -0.08],
  [9.35, -0.26],
  [10.08, -0.38],
  [10.52, -0.49],
  [10.84, -0.58],
];

function evalTorsoPoint(theta, y, outVec = new THREE.Vector3()) {
  const th = wrapAngle(theta);
  const absT = Math.abs(th);
  const backDist = absT;
  const frontDist = Math.PI - absT;

  const rx = sampleCurve(TORSO_RX_KEYS, y);
  const rz = sampleCurve(TORSO_RZ_KEYS, y);
  const zc = sampleCurve(TORSO_ZC_KEYS, y);

  let disp = 0.0;
  const backMask = 1.0 - smoothstep(1.35, 2.05, backDist);

  // Back anatomy
  const spineEnvY = smoothstep(5.40, 6.05, y) * (1.0 - smoothstep(9.55, 10.12, y));
  const furrowWidth = 0.16 + 0.05 * smoothstep(7.2, 8.8, y);
  disp -= 0.24 * gauss(backDist, 0.0, furrowWidth) * spineEnvY;

  const cleftEnv = smoothstep(5.15, 5.45, y) * (1.0 - smoothstep(6.25, 6.65, y));
  disp -= 0.26 * gauss(backDist, 0.0, 0.13) * cleftEnv;

  disp += 0.30 * gauss2(backDist, y, 0.62, 5.90, 0.44, 0.46);
  disp -= 0.022 * gauss2(backDist, y, 0.60, 5.38, 0.46, 0.16);

  disp += 0.165 * gauss2(backDist, y, 0.34, 7.15, 0.19, 0.92);
  disp += 0.115 * gauss2(backDist, y, 0.30, 8.35, 0.18, 0.58);

  const latYNorm = clamp((y - 6.85) / 2.25, 0.0, 1.0);
  const latCenterTheta = 0.58 + latYNorm * 0.86;
  const latEnvY = smoothstep(6.82, 7.45, y) * (1.0 - smoothstep(8.92, 9.52, y));
  disp += 0.25 * gauss(backDist, latCenterTheta, 0.38) * latEnvY;

  disp += 0.20 * gauss2(backDist, y, 0.72, 8.88, 0.38, 0.52);
  const scapLineY = 8.84 + (backDist - 0.35) * 0.46;
  const scapRidgeEnv = smoothstep(0.28, 0.46, backDist) * (1.0 - smoothstep(1.05, 1.32, backDist));
  disp += 0.085 * gauss(y, scapLineY, 0.115) * scapRidgeEnv;
  disp -= 0.04 * gauss(y, scapLineY - 0.18, 0.10) * scapRidgeEnv;

  disp += 0.09 * gauss2(backDist, y, 0.38, 8.95, 0.20, 0.44);

  const trapHalfW = 0.14 + 0.92 * smoothstep(8.35, 9.62, y) * (1.0 - 0.55 * smoothstep(9.72, 10.35, y));
  const trapMask = smoothstep(8.25, 8.75, y) * (1.0 - smoothstep(10.22, 10.65, y));
  disp += 0.18 * (1.0 - smoothstep(trapHalfW * 0.35, trapHalfW + 0.25, backDist)) * trapMask * backMask;

  disp += 0.055 * gauss2(backDist, y, 0.32, 10.30, 0.16, 0.42);

  // Flanks & ribs
  disp += 0.13 * gauss2(absT, y, 1.44, 6.72, 0.36, 0.38);
  disp -= 0.055 * gauss2(absT, y, 1.46, 6.26, 0.42, 0.15);

  const ribZone = smoothstep(1.05, 1.38, absT) * (1.0 - smoothstep(2.15, 2.48, absT));
  const ribYEnv = smoothstep(7.25, 7.60, y) * (1.0 - smoothstep(8.52, 8.82, y));
  const ribPhase = (y - 7.35 + (absT - 1.55) * 0.34) * Math.PI * 6.8;
  disp += 0.055 * Math.sin(ribPhase) * ribZone * ribYEnv;

  // Front anatomy
  const frontGrooveEnv = smoothstep(6.25, 6.75, y) * (1.0 - smoothstep(9.45, 9.75, y));
  disp -= 0.125 * gauss(frontDist, 0.0, 0.14) * frontGrooveEnv;

  const pecEnv = smoothstep(8.22, 8.48, y) * (1.0 - smoothstep(9.35, 9.65, y));
  disp += 0.28 * gauss(frontDist, 0.56, 0.48) * pecEnv;
  disp -= 0.08 * gauss2(frontDist, y, 0.58, 8.20, 0.46, 0.11);

  const abThetaEnv = gauss(frontDist, 0.26, 0.17);
  const abYEnv = smoothstep(6.38, 6.65, y) * (1.0 - smoothstep(8.02, 8.25, y));
  const abBands = 0.55 + 0.45 * Math.cos((y - 6.78) * Math.PI * 4.4);
  disp += 0.115 * abThetaEnv * abYEnv * abBands;

  const clavLineY = 9.48 + frontDist * 0.08;
  const clavEnv = smoothstep(0.14, 0.28, frontDist) * (1.0 - smoothstep(1.05, 1.32, frontDist));
  disp += 0.085 * gauss(y, clavLineY, 0.085) * clavEnv;

  const neckYNorm = clamp((y - 9.52) / 1.15, 0.0, 1.0);
  const scmCenter = 0.18 + neckYNorm * 0.92;
  const scmEnv = smoothstep(9.48, 9.75, y) * (1.0 - smoothstep(10.58, 10.82, y));
  disp += 0.072 * gauss(frontDist, scmCenter, 0.13) * scmEnv;

  disp += 0.18 * gauss2(absT, y, 1.57, 9.32, 0.34, 0.42);

  const xUnit = Math.sin(th);
  const zUnit = Math.cos(th);
  const ribSquare = 0.045 * smoothstep(7.8, 8.8, y) * (1.0 - smoothstep(9.5, 10.1, y));
  const squareMod = 1.0 + ribSquare * Math.cos(4.0 * th);

  const baseX = xUnit * rx * squareMod;
  const baseZ = zUnit * rz * squareMod;
  const baseR = Math.max(Math.hypot(baseX, baseZ), 1e-4);
  outVec.set(baseX + (baseX / baseR) * disp, y, zc + baseZ + (baseZ / baseR) * disp);
  return outVec;
}

function buildFusedTorsoGeometry(radialSegs = 64, heightSegs = 48) {
  const yMin = 5.18;
  const yMax = 10.84;
  const cols = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const tmp = new THREE.Vector3();

  for (let i = 0; i <= heightSegs; i++) {
    const vFrac = i / heightSegs;
    const y = lerp(yMin, yMax, vFrac);
    for (let j = 0; j <= radialSegs; j++) {
      const uFrac = j / radialSegs;
      evalTorsoPoint(uFrac * Math.PI * 2, y, tmp);
      positions.push(tmp.x, tmp.y, tmp.z);
      uvs.push(uFrac * 3.0, vFrac * 2.8);
    }
  }

  for (let i = 0; i < heightSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const botIdx = positions.length / 3;
  positions.push(0, yMin, sampleCurve(TORSO_ZC_KEYS, yMin));
  uvs.push(0.5, 0);
  for (let j = 0; j < radialSegs; j++) indices.push(botIdx, j + 1, j);

  const topIdx = positions.length / 3;
  const topStart = heightSegs * cols;
  positions.push(0, yMax, sampleCurve(TORSO_ZC_KEYS, yMax));
  uvs.push(0.5, 2.8);
  for (let j = 0; j < radialSegs; j++) indices.push(topIdx, topStart + j, topStart + j + 1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildSurfaceTendon(pairs, radiusFn, surfaceOffset = 0.004, segs = 12) {
  const pts = pairs.map(([th, y]) => {
    const p = evalTorsoPoint(th, y);
    const pOut = new THREE.Vector3(Math.sin(th), 0, Math.cos(th)).normalize();
    return p.addScaledVector(pOut, surfaceOffset);
  });
  return createMuscleBundle(pts, radiusFn, segs, 6, { rxRatio: 1.4, rzRatio: 0.36, lobeAmp: 0.0 });
}

// ---------------------------------------------------------------------------
// Organic Sculpting Helpers
// ---------------------------------------------------------------------------

function createSculptedLoft(rings, radialSegs = 28, vScale = 1.0, uScale = 1.0) {
  const ringCount = rings.length;
  const cols = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];

  const arc = [0];
  for (let i = 1; i < ringCount; i++) {
    arc.push(
      arc[i - 1] +
        Math.hypot(
          rings[i].x - rings[i - 1].x,
          rings[i].y - rings[i - 1].y,
          rings[i].z - rings[i - 1].z
        )
    );
  }
  const totalLen = Math.max(arc[ringCount - 1], 1e-4);

  for (let i = 0; i < ringCount; i++) {
    const r = rings[i];
    const v = (arc[i] / totalLen) * vScale;
    for (let j = 0; j < cols; j++) {
      const uFrac = j / radialSegs;
      const theta = uFrac * Math.PI * 2;
      let mod = 1.0 + (r.lobeAmp || 0) * Math.sin(theta * (r.lobeFreq || 4) + (r.lobePhase || 0));
      if (r.modFn) mod += r.modFn(wrapAngle(theta));
      positions.push(r.x + Math.sin(theta) * r.rx * mod, r.y, r.z + Math.cos(theta) * r.rz * mod);
      uvs.push(uFrac * uScale, v);
    }
  }

  for (let i = 0; i < ringCount - 1; i++) {
    const flip = rings[i + 1].y < rings[i].y;
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      if (flip) indices.push(a, d, b, a, c, d);
      else indices.push(a, b, d, a, d, c);
    }
  }

  const flipCaps = rings[ringCount - 1].y < rings[0].y;
  const botIdx = positions.length / 3;
  positions.push(rings[0].x, rings[0].y, rings[0].z);
  uvs.push(0.5, 0);
  for (let j = 0; j < radialSegs; j++) {
    if (flipCaps) indices.push(botIdx, j, j + 1);
    else indices.push(botIdx, j + 1, j);
  }

  const topIdx = positions.length / 3;
  const topStart = (ringCount - 1) * cols;
  const rLast = rings[ringCount - 1];
  positions.push(rLast.x, rLast.y, rLast.z);
  uvs.push(0.5, vScale);
  for (let j = 0; j < radialSegs; j++) {
    if (flipCaps) indices.push(topIdx, topStart + j + 1, topStart + j);
    else indices.push(topIdx, topStart + j, topStart + j + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createMuscleBundle(points, radiusFn, tubularSegs = 16, radialSegs = 10, options = {}) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((pt) => (pt.isVector3 ? pt : new THREE.Vector3(pt[0], pt[1], pt[2])))
  );
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const rxRatio = options.rxRatio ?? 1.0;
  const rzRatio = options.rzRatio ?? 1.0;
  const lobeAmp = options.lobeAmp ?? 0.04;
  const lobeFreq = options.lobeFreq ?? 3;
  const uScale = options.uScale ?? 1.0;
  const vScale = options.vScale ?? 1.0;

  const cols = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const pt = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    N.copy(frames.normals[i]);
    B.copy(frames.binormals[i]);
    const rad = Math.max(radiusFn(t), 0.006);

    for (let j = 0; j < cols; j++) {
      const uFrac = j / radialSegs;
      const theta = uFrac * Math.PI * 2;
      const mod = 1.0 + lobeAmp * Math.sin(theta * lobeFreq + t * 1.4);
      const nx = Math.cos(theta) * rad * rxRatio * mod;
      const by = Math.sin(theta) * rad * rzRatio * mod;
      positions.push(
        pt.x + N.x * nx + B.x * by,
        pt.y + N.y * nx + B.y * by,
        pt.z + N.z * nx + B.z * by
      );
      uvs.push(uFrac * uScale, t * vScale);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, c, d, a, d, b);
    }
  }

  const p0 = curve.getPointAt(0);
  const i0 = positions.length / 3;
  positions.push(p0.x, p0.y, p0.z);
  uvs.push(0.5, 0);
  for (let j = 0; j < radialSegs; j++) indices.push(i0, j, j + 1);

  const p1 = curve.getPointAt(1);
  const i1 = positions.length / 3;
  const topStart = tubularSegs * cols;
  positions.push(p1.x, p1.y, p1.z);
  uvs.push(0.5, vScale);
  for (let j = 0; j < radialSegs; j++) indices.push(i1, topStart + j + 1, topStart + j);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createDisplacedEllipsoid(rx, ry, rz, wSeg = 20, hSeg = 14, displaceFn = null) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    if (displaceFn) {
      const out = displaceFn(x, y, z);
      x = out[0];
      y = out[1];
      z = out[2];
    }
    pos.setXYZ(i, x * rx, y * ry, z * rz);
  }
  geo.computeVertexNormals();
  return geo;
}

function applyFiberUVs(geo, axis = 'y', uScale = 1.0, vScale = 1.0) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const sx = Math.max(bb.max.x - bb.min.x, 1e-4);
  const sy = Math.max(bb.max.y - bb.min.y, 1e-4);
  const sz = Math.max(bb.max.z - bb.min.z, 1e-4);
  for (let i = 0; i < pos.count; i++) {
    const nx = (pos.getX(i) - bb.min.x) / sx;
    const ny = (pos.getY(i) - bb.min.y) / sy;
    const nz = (pos.getZ(i) - bb.min.z) / sz;
    if (axis === 'x') uv.setXY(i, (ny * 0.72 + nz * 0.45) * uScale, nx * vScale);
    else if (axis === 'z') uv.setXY(i, (nx * 0.78 + ny * 0.35) * uScale, nz * vScale);
    else uv.setXY(i, (nx * 0.75 + nz * 0.55) * uScale, ny * vScale);
  }
  uv.needsUpdate = true;
  return geo;
}

function addMesh(parent, geo, mat, opts = {}) {
  const mesh = new THREE.Mesh(geo, mat);
  if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
  if (opts.rot) mesh.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
  mesh.castShadow = opts.castShadow !== undefined ? opts.castShadow : true;
  mesh.receiveShadow = opts.receiveShadow !== undefined ? opts.receiveShadow : true;
  if (opts.name) mesh.name = opts.name;
  parent.add(mesh);
  return mesh;
}

function cloneMap(tex, repX, repY) {
  if (!tex) return null;
  const c = tex.clone();
  c.wrapS = THREE.RepeatWrapping;
  c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(repX, repY);
  c.needsUpdate = true;
  return c;
}

function attachMuscleSSS(material, cacheKey = 'titan-muscle-sss-v4') {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      {
        vec3 _nSSS = normalize(geometryNormal);
        vec3 _vSSS = normalize(geometryViewDir);
        float _ndvSSS = clamp(dot(_nSSS, _vSSS), 0.0, 1.0);
        float _fresSSS = pow(1.0 - _ndvSSS, 2.5);
        vec3 _sssTint = vec3(0.46, 0.085, 0.036) * (0.45 + 0.55 * diffuseColor.rgb);
        #if NUM_DIR_LIGHTS > 0
          float _backSSS = pow(clamp(dot(-_vSSS, directionalLights[0].direction), 0.0, 1.0), 1.8);
          float _wrapSSS = clamp((dot(_nSSS, directionalLights[0].direction) + 0.45) / 1.45, 0.0, 1.0);
          outgoingLight += _sssTint * (_fresSSS * 0.24 + _fresSSS * _backSSS * 0.48 + _wrapSSS * 0.04) * directionalLights[0].color * 0.34;
        #else
          outgoingLight += _sssTint * _fresSSS * 0.20;
        #endif
      }
      #include <opaque_fragment>
      `
    );
  };
  return material;
}

// ---------------------------------------------------------------------------
// Quaternion Orientation Helper for -Y Limbs
// ---------------------------------------------------------------------------

const _downAxis = new THREE.Vector3(0, -1, 0);
const _tmpDir = new THREE.Vector3();
const _tmpZ = new THREE.Vector3();
const _tmpProj = new THREE.Vector3();
const _tmpCross = new THREE.Vector3();
const _tmpQRoll = new THREE.Quaternion();

function setLimbQuatAlongDir(targetQuat, dirVec, backHint = null) {
  _tmpDir.copy(dirVec).normalize();
  targetQuat.setFromUnitVectors(_downAxis, _tmpDir);
  if (backHint) {
    _tmpZ.set(0, 0, 1).applyQuaternion(targetQuat);
    _tmpProj.copy(backHint).addScaledVector(_tmpDir, -backHint.dot(_tmpDir));
    if (_tmpProj.lengthSq() > 1e-5) {
      _tmpProj.normalize();
      _tmpCross.crossVectors(_tmpZ, _tmpProj);
      const angle = Math.atan2(_tmpCross.dot(_tmpDir), clamp(_tmpZ.dot(_tmpProj), -1, 1));
      _tmpQRoll.setFromAxisAngle(_tmpDir, angle);
      targetQuat.premultiply(_tmpQRoll);
    }
  }
  return targetQuat;
}

// ---------------------------------------------------------------------------
// Main Builder: buildColossalTitan(textures)
// ---------------------------------------------------------------------------

export function buildColossalTitan(textures = {}) {
  const titanPos = CONFIG.TITAN_POS || { x: 0, y: 0, z: 115.6 };
  const wallH = CONFIG.WALL_HEIGHT ?? 10.0;
  const outerGateZ = CONFIG.OUTER_GATE_Z ?? 112.5;
  const titanH = CONFIG.TITAN_HEIGHT ?? 12.0;

  // Root moved/rotated freely in world space by titanGame.js
  const group = new THREE.Group();
  group.name = 'ColossalTitan';
  group.position.set(titanPos.x, titanPos.y, titanPos.z);

  // Ground-clamped body root
  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'BodyRoot';
  group.add(bodyRoot);

  // PBR Materials (identical quality to V3!)
  const muscleMap = cloneMap(textures.titanMuscleMap, 1.0, 1.0);
  const muscleNormal = cloneMap(textures.titanMuscleNormal, 1.0, 1.0);
  const muscleBump = cloneMap(textures.titanMuscleBump, 1.0, 1.0);
  const muscleRough = cloneMap(textures.titanMuscleRough, 1.0, 1.0);

  const limbMap = cloneMap(textures.titanMuscleMap, 1.0, 1.0);
  const limbNormal = cloneMap(textures.titanMuscleNormal, 1.0, 1.0);
  const limbBump = cloneMap(textures.titanMuscleBump, 1.0, 1.0);
  const limbRough = cloneMap(textures.titanMuscleRough, 1.0, 1.0);

  const boneMap = cloneMap(textures.titanBoneMap, 1.5, 1.5);

  const muscleMat = attachMuscleSSS(
    new THREE.MeshPhysicalMaterial({
      color: muscleMap ? 0xffffff : 0x9b241d,
      map: muscleMap,
      ...(muscleNormal
        ? { normalMap: muscleNormal, normalScale: new THREE.Vector2(1.25, 1.25) }
        : { bumpMap: muscleBump, bumpScale: 0.06 }),
      roughnessMap: muscleRough,
      roughness: muscleRough ? 0.96 : 0.48,
      metalness: 0.02,
      clearcoat: 0.22,
      clearcoatRoughness: 0.42,
    }),
    'titan-torso-sss-v4'
  );

  const limbMuscleMat = attachMuscleSSS(
    new THREE.MeshPhysicalMaterial({
      color: limbMap ? 0xffffff : 0x96211a,
      map: limbMap,
      ...(limbNormal
        ? { normalMap: limbNormal, normalScale: new THREE.Vector2(1.2, 1.2) }
        : { bumpMap: limbBump, bumpScale: 0.055 }),
      roughnessMap: limbRough,
      roughness: limbRough ? 0.95 : 0.46,
      metalness: 0.02,
      clearcoat: 0.20,
      clearcoatRoughness: 0.44,
    }),
    'titan-limb-sss-v4'
  );

  const deepMuscleMat = new THREE.MeshStandardMaterial({
    color: muscleMap ? 0x823630 : 0x52120e,
    map: limbMap,
    ...(limbNormal
      ? { normalMap: limbNormal, normalScale: new THREE.Vector2(0.85, 0.85) }
      : { bumpMap: limbBump, bumpScale: 0.045 }),
    roughness: 0.72,
    metalness: 0.02,
  });

  const tendonMat = new THREE.MeshStandardMaterial({
    color: 0xd0b3a4,
    map: boneMap,
    bumpMap: boneMap,
    bumpScale: 0.022,
    roughness: 0.56,
    metalness: 0.03,
  });

  const fasciaMat = new THREE.MeshStandardMaterial({
    color: 0x9e5248,
    map: boneMap,
    bumpMap: boneMap,
    bumpScale: 0.018,
    roughness: 0.64,
    metalness: 0.02,
  });

  const boneMat = new THREE.MeshStandardMaterial({
    color: boneMap ? 0xd9c3ae : 0xd4beaa,
    map: boneMap,
    bumpMap: boneMap,
    bumpScale: 0.038,
    roughness: 0.64,
    metalness: 0.02,
  });

  const spineBoneMat = new THREE.MeshStandardMaterial({
    color: 0xbfa190,
    map: boneMap,
    bumpMap: boneMap,
    bumpScale: 0.032,
    roughness: 0.70,
    metalness: 0.02,
  });

  const socketMat = new THREE.MeshStandardMaterial({
    color: 0x240c0a,
    roughness: 0.94,
    metalness: 0.0,
  });

  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xece0c6,
    emissive: 0x704218,
    emissiveIntensity: 0.58,
    roughness: 0.20,
    metalness: 0.04,
  });

  const pupilMat = new THREE.MeshStandardMaterial({
    color: 0x160a07,
    roughness: 0.22,
    metalness: 0.1,
  });

  const catchlightMat = new THREE.MeshBasicMaterial({ color: 0xffeed2 });

  // -------------------------------------------------------------------------
  // Exact Skeletal Dimensions
  // -------------------------------------------------------------------------
  const PELVIS_Y = 5.65;
  const PELVIS_Z = 0.12;
  const HIP_X = 0.98;
  const THIGH_LEN = 2.40; // knee at y = 3.25
  const SHIN_LEN = 2.77;  // ankle at y = 0.48
  const FOOT_SOLE_Y = -0.48; // sole exactly y = 0.00 when leg stands straight!

  const SHOULDER_X = 2.18;
  const SHOULDER_Y = 9.42;
  const SHOULDER_Z = -0.18;
  const UPPER_ARM_LEN = 2.214; // exact shoulder→elbow distance in grip pose!
  const FORE_ARM_LEN = 1.745;  // exact elbow→wrist distance in grip pose!

  // -------------------------------------------------------------------------
  // 1. PELVIS & TORSO PIVOTS
  // -------------------------------------------------------------------------
  const pelvisPivot = new THREE.Group();
  pelvisPivot.name = 'PelvisPivot';
  pelvisPivot.position.set(0, PELVIS_Y, PELVIS_Z);
  bodyRoot.add(pelvisPivot);

  const torsoPivot = new THREE.Group();
  torsoPivot.name = 'TorsoPivot';
  pelvisPivot.add(torsoPivot);

  // Offset mesh group so torso modeling stays in exact Titan root coords!
  const torsoOffset = new THREE.Group();
  torsoOffset.name = 'FusedTorso';
  torsoOffset.position.set(0, -PELVIS_Y, -PELVIS_Z);
  torsoPivot.add(torsoOffset);

  const torsoGeo = buildFusedTorsoGeometry(64, 48);
  addMesh(torsoOffset, torsoGeo, muscleMat, { name: 'FusedTorsoSurface' });

  // Flush arterial pink-brown fascia ribbons
  addMesh(
    torsoOffset,
    buildSurfaceTendon(
      [[Math.PI, 6.45], [Math.PI, 7.25], [Math.PI, 8.20], [Math.PI, 9.25]],
      (t) => 0.026 + 0.008 * Math.sin(t * Math.PI),
      0.004,
      14
    ),
    fasciaMat
  );
  for (const s of [-1, 1]) {
    addMesh(
      torsoOffset,
      buildSurfaceTendon(
        [[s * 0.34, 8.82], [s * 0.72, 9.02], [s * 1.15, 9.22], [s * 1.44, 9.34]],
        (t) => 0.030 * (1.0 - 0.15 * t),
        0.004,
        12
      ),
      fasciaMat
    );
    addMesh(
      torsoOffset,
      buildSurfaceTendon(
        [[s * 2.55, 6.18], [s * 1.98, 6.44], [s * 1.38, 6.56], [s * 0.65, 6.48]],
        (t) => 0.028 + 0.010 * Math.sin(t * Math.PI),
        0.004,
        12
      ),
      fasciaMat
    );
    addMesh(
      torsoOffset,
      buildSurfaceTendon(
        [[s * 2.98, 9.56], [s * 2.66, 9.96], [s * 2.24, 10.38], [s * 1.94, 10.74]],
        (t) => 0.030 * (1.0 - 0.18 * t),
        0.005,
        12
      ),
      fasciaMat
    );
    addMesh(
      torsoOffset,
      buildSurfaceTendon(
        [[s * 2.92, 8.42], [s * 2.52, 8.38], [s * 2.08, 8.62], [s * 1.78, 8.95]],
        () => 0.024,
        0.003,
        10
      ),
      fasciaMat
    );
  }

  // Embedded low-relief warm bone-pink spine flush inside dorsal furrow
  const spineGroup = new THREE.Group();
  spineGroup.name = 'EmbeddedSpine';
  torsoOffset.add(spineGroup);

  const vertGeo = createDisplacedEllipsoid(0.088, 0.056, 0.068, 12, 8);
  const spinousGeo = createDisplacedEllipsoid(0.040, 0.052, 0.058, 10, 6);
  const spPts = [];
  for (let i = 0; i < 20; i++) {
    spPts.push(evalTorsoPoint(0.0, lerp(6.18, 10.48, i / 19)));
  }
  const spCurve = new THREE.CatmullRomCurve3(spPts);
  for (let i = 0; i < 20; i++) {
    const t = i / 19;
    const p = spCurve.getPointAt(t);
    const tan = spCurve.getTangentAt(t);
    const s = 1.0 - 0.34 * t;
    const vHold = new THREE.Group();
    vHold.position.set(p.x, p.y, p.z + 0.008);
    vHold.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
    spineGroup.add(vHold);
    addMesh(vHold, vertGeo, spineBoneMat, { scale: [s, s, s] });
    addMesh(vHold, spinousGeo, spineBoneMat, {
      pos: [0, -0.01, 0.032 * s],
      rot: [0.32, 0, 0],
      scale: [s, s, s],
    });
  }

  // -------------------------------------------------------------------------
  // 2. HEAD PIVOT & ICONIC SKULL (EXACT apex y = 12.00 + 1st-Person eyeAnchor!)
  // -------------------------------------------------------------------------
  const headPivot = new THREE.Group();
  headPivot.name = 'HeadPivot';
  headPivot.position.set(0, 10.58, -0.52);
  torsoOffset.add(headPivot);

  const skullGroup = new THREE.Group();
  skullGroup.name = 'SkullHead';
  skullGroup.position.set(0, 0.65, -0.10);
  skullGroup.rotation.x = 0.26;
  headPivot.add(skullGroup);

  const craniumGeo = createDisplacedEllipsoid(0.60, 0.72, 0.77, 32, 22, (x, y, z) => {
    if (y > 0) {
      x *= 1.0 - 0.06 * y;
      z *= 1.02 - 0.04 * y;
    } else {
      x *= 0.87 + 0.13 * (1 + y);
    }
    if (z < -0.5 && y > -0.1 && y < 0.35) {
      z -= 0.085 * Math.sin(((y + 0.1) / 0.45) * Math.PI);
    }
    if (z > 0.3 && y > -0.4 && y < 0.4) {
      z += 0.055 * Math.sin(((y + 0.4) / 0.8) * Math.PI);
    }
    return [x, y, z];
  });
  addMesh(skullGroup, craniumGeo, boneMat, { pos: [0, 0.18, 0.02], name: 'Cranium' });

  for (const s of [-1, 1]) {
    addMesh(skullGroup, applyFiberUVs(createDisplacedEllipsoid(0.11, 0.28, 0.24, 14, 10), 'y', 0.6, 0.6), muscleMat, {
      pos: [s * 0.515, 0.16, -0.02],
      rot: [0.15, s * 0.12, -s * 0.22],
    });
    addMesh(skullGroup, applyFiberUVs(createDisplacedEllipsoid(0.26, 0.22, 0.16, 12, 10), 'y', 0.6, 0.6), muscleMat, {
      pos: [s * 0.22, -0.18, 0.59],
      rot: [-0.25, s * 0.2, 0],
    });
    addMesh(
      skullGroup,
      createMuscleBundle([[s * 0.04, 0.18, -0.77], [s * 0.28, 0.22, -0.72], [s * 0.49, 0.12, -0.48]], (t) => 0.10 - 0.02 * t, 10, 8, { lobeAmp: 0.0 }),
      boneMat
    );
    addMesh(skullGroup, createDisplacedEllipsoid(0.195, 0.135, 0.095, 14, 10), socketMat, {
      pos: [s * 0.235, 0.02, -0.59],
      rot: [0.05, -s * 0.22, s * 0.08],
    });
    addMesh(skullGroup, new THREE.SphereGeometry(0.096, 14, 12), eyeMat, {
      pos: [s * 0.232, 0.018, -0.665],
      castShadow: false,
      receiveShadow: false,
    });
    addMesh(skullGroup, new THREE.SphereGeometry(0.044, 10, 10), pupilMat, {
      pos: [s * 0.226, 0.008, -0.742],
      castShadow: false,
      receiveShadow: false,
    });
    addMesh(skullGroup, new THREE.SphereGeometry(0.013, 6, 6), catchlightMat, {
      pos: [s * 0.226 - 0.014, 0.032, -0.778],
      castShadow: false,
      receiveShadow: false,
    });
    addMesh(
      skullGroup,
      createMuscleBundle([[s * 0.11, -0.06, -0.73], [s * 0.24, -0.075, -0.745], [s * 0.37, -0.05, -0.66]], (t) => 0.026 + 0.007 * Math.sin(t * Math.PI), 8, 6, { lobeAmp: 0.0 }),
      limbMuscleMat
    );
    addMesh(
      skullGroup,
      createMuscleBundle([[s * 0.16, -0.14, -0.73], [s * 0.43, -0.12, -0.55], [s * 0.53, -0.06, -0.16]], (t) => 0.082 + 0.018 * Math.sin(t * Math.PI), 10, 8, { lobeAmp: 0.0 }),
      boneMat
    );
    addMesh(
      skullGroup,
      createMuscleBundle([[s * 0.40, -0.14, -0.45], [s * 0.45, -0.34, -0.34], [s * 0.38, -0.54, -0.22]], (t) => 0.125 + 0.035 * Math.sin(t * Math.PI), 10, 8, { rxRatio: 0.78, rzRatio: 1.25 }),
      limbMuscleMat
    );
    addMesh(
      skullGroup,
      createMuscleBundle([[s * 0.26, -0.16, -0.67], [s * 0.33, -0.34, -0.58], [s * 0.28, -0.52, -0.56]], () => 0.062, 8, 8, { lobeAmp: 0.0 }),
      tendonMat
    );
    addMesh(skullGroup, createDisplacedEllipsoid(0.068, 0.13, 0.095, 8, 6), deepMuscleMat, {
      pos: [s * 0.55, -0.08, -0.02],
    });
  }

  addMesh(skullGroup, createDisplacedEllipsoid(0.084, 0.185, 0.12, 10, 8), boneMat, { pos: [0, 0.03, -0.77], rot: [0.25, 0, 0] });
  addMesh(skullGroup, createDisplacedEllipsoid(0.024, 0.11, 0.072, 8, 6), spineBoneMat, { pos: [0, -0.11, -0.78], rot: [0.15, 0, 0] });
  addMesh(skullGroup, createDisplacedEllipsoid(0.10, 0.12, 0.08, 10, 8), socketMat, { pos: [0, -0.145, -0.715] });
  addMesh(skullGroup, createDisplacedEllipsoid(0.35, 0.18, 0.37, 16, 10), boneMat, { pos: [0, -0.28, -0.44] });
  addMesh(
    skullGroup,
    createMuscleBundle(
      [[-0.39, -0.44, -0.06], [-0.35, -0.58, -0.42], [0.0, -0.64, -0.66], [0.35, -0.58, -0.42], [0.39, -0.44, -0.06]],
      (t) => 0.135 + 0.035 * Math.sin(t * Math.PI),
      18,
      10,
      { rxRatio: 0.85, rzRatio: 1.12, lobeAmp: 0.0 }
    ),
    boneMat
  );
  addMesh(skullGroup, createDisplacedEllipsoid(0.27, 0.085, 0.23, 12, 8), socketMat, { pos: [0, -0.44, -0.56] });

  const toothGeo = new THREE.BoxGeometry(0.048, 0.084, 0.045);
  for (let i = -3; i <= 3; i++) {
    const a = i * 0.22;
    const tx = Math.sin(a) * 0.27;
    const tz = -0.735 + (1 - Math.cos(a)) * 0.27;
    addMesh(skullGroup, toothGeo, boneMat, { pos: [tx, -0.36, tz], rot: [0, -a, 0] });
    addMesh(skullGroup, toothGeo, boneMat, { pos: [tx * 0.94, -0.50, tz + 0.03], rot: [0, -a, 0] });
  }

  // Exact height calibration -> TRUE cranium vertex apex lands at EXACT world y = 12.00!
  group.updateMatrixWorld(true);
  let trueHeadMaxY = -Infinity;
  const _hv = new THREE.Vector3();
  skullGroup.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      _hv.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (_hv.y > trueHeadMaxY) trueHeadMaxY = _hv.y;
    }
  });
  const heightCorrection = titanH - (trueHeadMaxY - titanPos.y);
  if (Math.abs(heightCorrection) > 0.002) skullGroup.position.y += heightCorrection;

  // 1st-person Titan POV eye camera anchor inside brow facing straight -Z
  const eyeAnchor = new THREE.Object3D();
  eyeAnchor.name = 'EyePOVAnchor';
  eyeAnchor.position.set(0, 0.08, -0.92);
  skullGroup.add(eyeAnchor);

  // -------------------------------------------------------------------------
  // 3. ARTICULATED ARMS (Built along -Y from exact shoulder sockets!)
  //    +X rotation swings arm FORWARD (-Z)!
  //    +Z rotation swings RIGHT arm OUTWARD (+X); -Z swings LEFT outward (-X)!
  // -------------------------------------------------------------------------
  function buildArticulatedArm(side) {
    const armPivot = new THREE.Group();
    armPivot.name = side < 0 ? 'LeftArmPivot' : 'RightArmPivot';
    armPivot.position.set(side * SHOULDER_X, SHOULDER_Y, SHOULDER_Z);
    torsoOffset.add(armPivot);

    // Seamless rounded shoulder deltoid cap anchored INSIDE torso socket (never tears at any pose!)
    const shoulderCap = applyFiberUVs(createDisplacedEllipsoid(0.76, 0.78, 0.78, 20, 16), 'y', 0.85, 0.9);
    addMesh(armPivot, shoulderCap, muscleMat, { pos: [side * 0.08, 0.04, 0.0] });

    // Upper arm loft along local -Y (0 -> -UPPER_ARM_LEN)
    const upperRings = [];
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      const y = -u * UPPER_ARM_LEN;
      const rx = sampleCurve([[0.0, 0.74], [0.22, 0.68], [0.52, 0.58], [0.82, 0.44], [1.0, 0.39]], u);
      const rz = sampleCurve([[0.0, 0.72], [0.22, 0.66], [0.52, 0.56], [0.82, 0.43], [1.0, 0.38]], u);
      upperRings.push({
        x: 0,
        y,
        z: 0,
        rx,
        rz,
        lobeAmp: 0.0,
        modFn: (th) => {
          let m = 0.0;
          m += 0.08 * gauss2(Math.abs(th), u, 1.57, 0.12, 0.45, 0.20);
          m += 0.10 * gauss2(Math.PI - Math.abs(th), u, 0.0, 0.52, 0.55, 0.24);
          m += 0.085 * gauss2(Math.abs(th), u, 0.0, 0.50, 0.65, 0.26);
          return m;
        },
      });
    }
    addMesh(armPivot, createSculptedLoft(upperRings, 28, 2.2, 1.8), limbMuscleMat, { name: 'UpperArm' });

    // Subtle tricep tendon strip along back (+Z)
    addMesh(
      armPivot,
      createMuscleBundle([[0, -0.30, 0.52], [0, -UPPER_ARM_LEN * 0.58, 0.46], [0, -UPPER_ARM_LEN, 0.25]], (t) => 0.048 + 0.02 * Math.sin(t * Math.PI), 10, 6, { rxRatio: 1.35, rzRatio: 0.4, lobeAmp: 0.0 }),
      tendonMat
    );

    // Forearm pivot right at elbow socket
    const forearmPivot = new THREE.Group();
    forearmPivot.name = side < 0 ? 'LeftForearmPivot' : 'RightForearmPivot';
    forearmPivot.position.set(0, -UPPER_ARM_LEN, 0);
    armPivot.add(forearmPivot);

    // Blended elbow joint cap
    addMesh(forearmPivot, applyFiberUVs(createDisplacedEllipsoid(0.39, 0.37, 0.39, 16, 12), 'y', 0.65, 0.65), limbMuscleMat);

    // Forearm loft along local -Y (0 -> -FORE_ARM_LEN)
    const foreRings = [];
    for (let i = 0; i <= 18; i++) {
      const u = i / 18;
      const y = -u * FORE_ARM_LEN;
      const rx = sampleCurve([[0.0, 0.39], [0.24, 0.45], [0.56, 0.35], [0.86, 0.26], [1.0, 0.24]], u);
      const rz = sampleCurve([[0.0, 0.38], [0.24, 0.43], [0.56, 0.33], [0.86, 0.23], [1.0, 0.21]], u);
      foreRings.push({ x: 0, y, z: 0, rx, rz, lobeAmp: 0.04, lobeFreq: 5 });
    }
    addMesh(forearmPivot, createSculptedLoft(foreRings, 26, 2.0, 1.6), limbMuscleMat, { name: 'Forearm' });

    for (let k = -1; k <= 1; k++) {
      const ang = k * 0.52;
      const fx = Math.sin(ang) * 0.25;
      const fz = -Math.cos(ang) * 0.25;
      addMesh(
        forearmPivot,
        createMuscleBundle([[fx * 1.15, -FORE_ARM_LEN * 0.16, fz * 1.15], [fx * 0.96, -FORE_ARM_LEN * 0.58, fz * 0.96], [fx * 0.78, -FORE_ARM_LEN, fz * 0.78]], (t) => 0.034 * (1.0 - 0.18 * t), 8, 6, { lobeAmp: 0.0 }),
        tendonMat
      );
    }

    // Wrist & Hand assembly mounted at forearm end (0, -FORE_ARM_LEN, 0)
    const handPivot = new THREE.Group();
    handPivot.name = side < 0 ? 'LeftHandPivot' : 'RightHandPivot';
    handPivot.position.set(0, -FORE_ARM_LEN, 0);
    forearmPivot.add(handPivot);

    // Fibrous wrist tendon wrap cuffs
    addMesh(handPivot, new THREE.TorusGeometry(0.245, 0.056, 10, 20), tendonMat, {
      pos: [0, 0.02, 0],
      rot: [Math.PI * 0.5, 0, 0],
      scale: [1.14, 1.08, 0.88],
    });
    addMesh(handPivot, new THREE.TorusGeometry(0.235, 0.036, 8, 18), spineBoneMat, {
      pos: [0, -0.10, 0],
      rot: [Math.PI * 0.5, 0, 0],
      scale: [1.12, 1.02, 0.86],
    });

    // Sculpted palm extending along -Y (with slight curl for clenched fists in walk/punch!)
    const palmGeo = applyFiberUVs(
      createDisplacedEllipsoid(0.42, 0.48, 0.16, 18, 12, (x, y, z) => {
        if (y < 0) x *= 1.0 - 0.15 * y;
        return [x, y, z];
      }),
      'y',
      0.85,
      0.95
    );
    addMesh(handPivot, palmGeo, limbMuscleMat, { pos: [0, -0.40, 0] });

    const fingerPivots = [];
    const fSpecs = [
      { x: -side * 0.30, len: 0.62, rad: 0.082 },
      { x: -side * 0.10, len: 0.70, rad: 0.086 },
      { x: side * 0.10, len: 0.64, rad: 0.080 },
      { x: side * 0.29, len: 0.52, rad: 0.070 },
    ];
    for (const fs of fSpecs) {
      addMesh(handPivot, createDisplacedEllipsoid(fs.rad * 0.95, fs.rad * 0.82, fs.rad * 0.95, 10, 8), spineBoneMat, {
        pos: [fs.x, -0.78, -0.02],
      });
      const fp = new THREE.Group();
      fp.position.set(fs.x, -0.78, 0);
      handPivot.add(fp);

      addMesh(fp, createMuscleBundle([[0, 0, 0], [0, -fs.len * 0.46, -0.06], [0, -fs.len * 0.85, -0.22]], (t) => fs.rad * (1.0 - 0.24 * t), 8, 8, { lobeAmp: 0.0 }), limbMuscleMat);
      addMesh(fp, createDisplacedEllipsoid(fs.rad * 0.50, fs.rad * 0.50, fs.rad * 0.24, 8, 6), boneMat, {
        pos: [0, -fs.len * 0.82, -0.26],
      });
      fingerPivots.push(fp);
    }

    // Opposable thumb on medial side
    const thumbPivot = new THREE.Group();
    thumbPivot.position.set(-side * 0.38, -0.32, -0.04);
    handPivot.add(thumbPivot);
    addMesh(
      thumbPivot,
      createMuscleBundle([[0, 0, 0], [-side * 0.16, -0.20, -0.10], [-side * 0.20, -0.40, -0.22]], (t) => 0.095 * (1.0 - 0.22 * t), 8, 8, { lobeAmp: 0.0 }),
      limbMuscleMat
    );
    fingerPivots.push(thumbPivot);

    const strikePoint = new THREE.Object3D();
    strikePoint.position.set(0, -0.95, -0.22);
    handPivot.add(strikePoint);

    // Dynamic steam anchor on elbow & wrist
    const elbowSteam = new THREE.Object3D();
    forearmPivot.add(elbowSteam);
    const wristSteam = new THREE.Object3D();
    handPivot.add(wristSteam);

    return { side, armPivot, forearmPivot, handPivot, fingerPivots, strikePoint, elbowSteam, wristSteam };
  }

  const leftArm = buildArticulatedArm(-1);
  const rightArm = buildArticulatedArm(+1);

  // -------------------------------------------------------------------------
  // 4. ARTICULATED LEGS (Built along -Y from exact hip sockets!)
  //    +X rotation swings leg FORWARD (-Z)!
  //    -X rotation on shinPivot bends knee BACKWARD (+Z)!
  // -------------------------------------------------------------------------
  function buildArticulatedLeg(side) {
    const legPivot = new THREE.Group();
    legPivot.name = side < 0 ? 'LeftLegPivot' : 'RightLegPivot';
    legPivot.position.set(side * HIP_X, 0.0, 0.0); // hip relative to pelvisPivot (y = PELVIS_Y = 5.65!)
    pelvisPivot.add(legPivot);

    // Rounded hip cap buried inside pelvis skirt (zero gap on high kicks!)
    addMesh(legPivot, applyFiberUVs(createDisplacedEllipsoid(0.95, 0.85, 0.90, 20, 14), 'y', 0.9, 0.8), muscleMat, {
      pos: [0, 0.12, 0],
    });

    // Thigh loft along local -Y (0 -> -THIGH_LEN)
    const thighRings = [];
    for (let i = 0; i <= 16; i++) {
      const u = i / 16;
      const y = -u * THIGH_LEN;
      const rx = sampleCurve([[0.0, 0.98], [0.28, 1.08], [0.62, 1.00], [0.88, 0.78], [1.0, 0.71]], u);
      const rz = sampleCurve([[0.0, 0.94], [0.28, 1.06], [0.62, 1.02], [0.88, 0.80], [1.0, 0.73]], u);
      thighRings.push({
        x: 0,
        y,
        z: 0,
        rx,
        rz,
        lobeAmp: 0.0,
        modFn: (th) => {
          const absT = Math.abs(th);
          let m = 0.0;
          m += 0.095 * gauss2(Math.PI - absT, u, 0.26, 0.45, 0.48, 0.30);
          m += 0.075 * gauss2(absT, u, 0.42, 0.48, 0.38, 0.32);
          m -= 0.045 * gauss2(absT, u, 0.0, 0.48, 0.15, 0.28);
          return m;
        },
      });
    }
    addMesh(legPivot, createSculptedLoft(thighRings, 32, 1.5, 2.0), limbMuscleMat, { name: 'Thigh' });

    // Knee / Shin Pivot
    const shinPivot = new THREE.Group();
    shinPivot.name = side < 0 ? 'LeftShinPivot' : 'RightShinPivot';
    shinPivot.position.set(0, -THIGH_LEN, 0);
    legPivot.add(shinPivot);

    // Smooth blended knee cap
    addMesh(shinPivot, applyFiberUVs(createDisplacedEllipsoid(0.70, 0.56, 0.70, 18, 12), 'y', 0.8, 0.7), limbMuscleMat);
    addMesh(shinPivot, createDisplacedEllipsoid(0.24, 0.22, 0.13, 12, 10), spineBoneMat, { pos: [0, 0.04, -0.60] });

    // Iconic colossal pillar calf loft along local -Y (0 -> -SHIN_LEN)
    const calfRings = [];
    for (let i = 0; i <= 18; i++) {
      const u = i / 18;
      const y = -u * SHIN_LEN;
      const rx = sampleCurve([[0.0, 0.70], [0.22, 0.87], [0.48, 0.90], [0.80, 0.68], [1.0, 0.54]], u);
      const rz = sampleCurve([[0.0, 0.73], [0.22, 0.93], [0.48, 0.96], [0.80, 0.74], [1.0, 0.58]], u);
      calfRings.push({
        x: 0,
        y,
        z: 0,
        rx,
        rz,
        lobeAmp: 0.0,
        modFn: (th) => {
          const absT = Math.abs(th);
          let m = 0.0;
          m += 0.10 * gauss2(absT, u, 0.52, 0.36, 0.34, 0.26);
          m -= 0.065 * gauss2(absT, u, 0.0, 0.38, 0.16, 0.26);
          m += 0.04 * gauss2(Math.PI - absT, u, 0.0, 0.45, 0.22, 0.32);
          return m;
        },
      });
    }
    addMesh(shinPivot, createSculptedLoft(calfRings, 32, 1.5, 2.0), limbMuscleMat, { name: 'Calf' });

    // Achilles tendon ribbon
    addMesh(
      shinPivot,
      createMuscleBundle([[0, -SHIN_LEN + 0.10, 0.58], [0, -SHIN_LEN * 0.68, 0.62], [0, -SHIN_LEN * 0.36, 0.88]], (t) => 0.08 + 0.035 * Math.sin(t * Math.PI), 10, 6, { rxRatio: 1.35, rzRatio: 0.45, lobeAmp: 0.0 }),
      tendonMat
    );

    // Ankle / Foot Pivot
    const footPivot = new THREE.Group();
    footPivot.name = side < 0 ? 'LeftFootPivot' : 'RightFootPivot';
    footPivot.position.set(0, -SHIN_LEN, 0);
    shinPivot.add(footPivot);

    const footBaseGeo = createSculptedLoft(
      [
        { x: 0, y: FOOT_SOLE_Y + 0.004, z: -0.22, rx: 0.56, rz: 1.06, lobeAmp: 0.025, lobeFreq: 4 },
        { x: 0, y: FOOT_SOLE_Y + 0.15, z: -0.18, rx: 0.60, rz: 1.08, lobeAmp: 0.035, lobeFreq: 5 },
        { x: 0, y: FOOT_SOLE_Y + 0.31, z: -0.06, rx: 0.55, rz: 0.90, lobeAmp: 0.03, lobeFreq: 4 },
        { x: 0, y: FOOT_SOLE_Y + 0.52, z: 0.05, rx: 0.53, rz: 0.62, lobeAmp: 0.025, lobeFreq: 4 },
      ],
      20,
      1.0,
      1.4
    );
    addMesh(footPivot, footBaseGeo, limbMuscleMat, { name: 'FootBody' });

    const heelGeo = applyFiberUVs(
      createDisplacedEllipsoid(0.49, 0.28, 0.42, 12, 8, (x, y, z) => {
        if (y < -0.68) y = -0.68;
        return [x, y, z];
      }),
      'z',
      0.8,
      0.8
    );
    addMesh(footPivot, heelGeo, deepMuscleMat, { pos: [0, FOOT_SOLE_Y + 0.195, 0.44] });

    const toeSpecs = [
      { x: -side * 0.34, z: -1.10, len: 0.50, rad: 0.155 },
      { x: -side * 0.14, z: -1.14, len: 0.48, rad: 0.125 },
      { x: side * 0.06, z: -1.10, len: 0.44, rad: 0.114 },
      { x: side * 0.24, z: -1.03, len: 0.40, rad: 0.102 },
      { x: side * 0.41, z: -0.92, len: 0.34, rad: 0.092 },
    ];
    for (const ts of toeSpecs) {
      addMesh(
        footPivot,
        createMuscleBundle(
          [[ts.x, FOOT_SOLE_Y + ts.rad * 1.02, ts.z + ts.len * 0.72], [ts.x, FOOT_SOLE_Y + ts.rad * 0.98, ts.z + ts.len * 0.25], [ts.x, FOOT_SOLE_Y + ts.rad * 0.88, ts.z - ts.len * 0.18]],
          (t) => ts.rad * (1.0 - 0.22 * t),
          8,
          8,
          { lobeAmp: 0.02 }
        ),
        limbMuscleMat
      );
      addMesh(footPivot, createDisplacedEllipsoid(ts.rad * 0.54, ts.rad * 0.22, ts.rad * 0.52, 8, 6), spineBoneMat, {
        pos: [ts.x, FOOT_SOLE_Y + ts.rad * 1.08, ts.z - ts.len * 0.06],
      });
    }

    // Exact sole contact markers for ground clamping in EVERY pose!
    const soleMarkers = [
      new THREE.Object3D(),
      new THREE.Object3D(),
      new THREE.Object3D(),
    ];
    soleMarkers[0].position.set(0, FOOT_SOLE_Y, 0.48);  // heel
    soleMarkers[1].position.set(-0.35, FOOT_SOLE_Y, -1.10); // inner toe
    soleMarkers[2].position.set(0.35, FOOT_SOLE_Y, -1.00);  // outer toe
    soleMarkers.forEach((m) => footPivot.add(m));

    const kickStrikePoint = new THREE.Object3D();
    kickStrikePoint.position.set(0, FOOT_SOLE_Y + 0.18, -1.32);
    footPivot.add(kickStrikePoint);

    const kneeSteam = new THREE.Object3D();
    shinPivot.add(kneeSteam);

    return { side, legPivot, shinPivot, footPivot, soleMarkers, kickStrikePoint, kneeSteam };
  }

  const leftLeg = buildArticulatedLeg(-1);
  const rightLeg = buildArticulatedLeg(+1);

  // -------------------------------------------------------------------------
  // 5. DYNAMIC STEAM ANCHORS (Attached to moving anatomy!)
  // -------------------------------------------------------------------------
  const dynamicSteamNodes = [];
  function addSteamNode(parent, lx, ly, lz) {
    const o = new THREE.Object3D();
    o.position.set(lx, ly, lz);
    parent.add(o);
    dynamicSteamNodes.push(o);
  }
  addSteamNode(torsoOffset, -2.35, 10.12, -0.08);
  addSteamNode(torsoOffset, +2.35, 10.12, -0.08);
  addSteamNode(torsoOffset, -1.25, 10.02, 0.45);
  addSteamNode(torsoOffset, +1.25, 10.02, 0.45);
  addSteamNode(torsoOffset, 0.0, 9.15, 1.15);
  addSteamNode(torsoOffset, -1.15, 8.85, 1.12);
  addSteamNode(torsoOffset, +1.15, 8.85, 1.12);
  addSteamNode(torsoOffset, 0.0, 7.65, 1.10);
  addSteamNode(torsoOffset, 0.0, 10.42, -0.24);
  addSteamNode(torsoOffset, -1.05, 8.95, -1.32);
  addSteamNode(torsoOffset, +1.05, 8.95, -1.32);
  dynamicSteamNodes.push(leftArm.elbowSteam, rightArm.elbowSteam, leftArm.wristSteam, rightArm.wristSteam);
  dynamicSteamNodes.push(leftLeg.kneeSteam, rightLeg.kneeSteam);

  // Initial static array populated below after setting initial 'grip' pose
  const steamAnchors = dynamicSteamNodes.map(() => new THREE.Vector3());

  function getSteamWorldAnchors() {
    group.updateMatrixWorld(true);
    for (let i = 0; i < dynamicSteamNodes.length; i++) {
      dynamicSteamNodes[i].getWorldPosition(steamAnchors[i]);
    }
    return steamAnchors;
  }

  // -------------------------------------------------------------------------
  // 6. ARTICULATED POSE ENGINE (setAction + automatic sole ground clamping!)
  // -------------------------------------------------------------------------
  const _qArm = new THREE.Quaternion();
  const _qFore = new THREE.Quaternion();
  const _qInvParent = new THREE.Quaternion();
  const _pS = new THREE.Vector3();
  const _pE = new THREE.Vector3();
  const _pW = new THREE.Vector3();
  const _dirSE = new THREE.Vector3();
  const _dirEW = new THREE.Vector3();
  const _backZ = new THREE.Vector3(0, 0, 1);
  const _upY = new THREE.Vector3(0, 1, 0);
  const _tmpW = new THREE.Vector3();

  let currentAction = 'grip';
  let currentPhase = 0;
  let lastPunchHand = 'right';
  const baseHeadY = headPivot.position.y;
  const baseSkullPitch = skullGroup.rotation.x;

  function resetAllRotations() {
    bodyRoot.position.set(0, 0, 0);
    pelvisPivot.position.set(0, PELVIS_Y, PELVIS_Z);
    pelvisPivot.rotation.set(0, 0, 0);
    torsoPivot.rotation.set(0, 0, 0);
    torsoPivot.scale.set(1, 1, 1);
    headPivot.position.y = baseHeadY;
    headPivot.rotation.set(0, 0, 0);
    skullGroup.rotation.set(baseSkullPitch, 0, 0);

    for (const arm of [leftArm, rightArm]) {
      arm.armPivot.rotation.set(0, 0, 0);
      arm.forearmPivot.rotation.set(0, 0, 0);
      arm.handPivot.rotation.set(0, 0, 0);
      for (const fp of arm.fingerPivots) fp.rotation.set(0, 0, 0);
    }
    for (const leg of [leftLeg, rightLeg]) {
      leg.legPivot.rotation.set(0, 0, 0);
      leg.shinPivot.rotation.set(0, 0, 0);
      leg.footPivot.rotation.set(0, 0, 0);
    }
  }

  function applyGripPose(time) {
    const breath = Math.sin(time * 1.52);
    const breathSlow = Math.sin(time * 0.62);

    torsoPivot.scale.set(1.0 + breath * 0.015, 1.0 + breath * 0.006, 1.0 + breath * 0.018);
    torsoPivot.rotation.x = breath * 0.008;
    headPivot.position.y = baseHeadY + breath * 0.014;
    headPivot.rotation.y = Math.sin(time * 0.42) * 0.085;
    skullGroup.rotation.x = baseSkullPitch + breath * 0.02 + breathSlow * 0.015;
    skullGroup.rotation.z = Math.sin(time * 0.31) * 0.025;

    // Slight powerful battle stance with feet planted cleanly on y = 0.0
    leftLeg.legPivot.rotation.set(-0.08, 0.22, -0.08);
    leftLeg.shinPivot.rotation.set(0.0, 0, 0);
    leftLeg.footPivot.rotation.set(0.08, 0, 0.08);

    rightLeg.legPivot.rotation.set(0.10, -0.14, 0.07);
    rightLeg.shinPivot.rotation.set(-0.08, 0, 0);
    rightLeg.footPivot.rotation.set(-0.02, 0, -0.07);

    // Exact socket-to-socket IK arms locked cleanly onto BOTH breach piers (±2.98, 10.0, 112.5)!
    const wallCenterLocalZ = outerGateZ - titanPos.z; // -3.10
    for (const arm of [leftArm, rightArm]) {
      const s = arm.side;
      _pS.set(s * SHOULDER_X, SHOULDER_Y, SHOULDER_Z);
      _pE.set(s * 3.96, 10.40 + breath * 0.015, -1.06);
      _pW.set(s * 2.98, wallH + 0.28, wallCenterLocalZ + 0.60);

      _dirSE.subVectors(_pE, _pS);
      setLimbQuatAlongDir(_qArm, _dirSE, _backZ);
      arm.armPivot.quaternion.copy(_qArm);

      _dirEW.subVectors(_pW, _pE);
      setLimbQuatAlongDir(_qFore, _dirEW, _upY);
      _qInvParent.copy(_qArm).invert();
      arm.forearmPivot.quaternion.copy(_qInvParent).multiply(_qFore);

      // Hand arches horizontally flat along wall top (-Z) gripping stone crest!
      _qInvParent.copy(_qFore).invert();
      _qArm.setFromEuler(new THREE.Euler(1.58, 0, 0)); // aligns -Y hand along -Z flat onto wall!
      arm.handPivot.quaternion.copy(_qInvParent).multiply(_qArm);

      // Fingers curl downward slightly over crest (+Z local = down after Rx(+PI/2)!)
      const grip = Math.sin(time * 1.52 + 0.5) * 0.02;
      for (let i = 0; i < arm.fingerPivots.length; i++) {
        arm.fingerPivots[i].rotation.x = i < 4 ? -0.45 - grip : -0.18;
      }
    }
  }

  function applyIdlePose(time) {
    const b = Math.sin(time * 1.45);
    pelvisPivot.position.y = PELVIS_Y - 0.06 + b * 0.03;
    torsoPivot.rotation.x = -0.04 + b * 0.016;
    torsoPivot.scale.set(1.0 + b * 0.018, 1.0 + b * 0.008, 1.0 + b * 0.022);
    headPivot.rotation.y = Math.sin(time * 0.38) * 0.14;
    skullGroup.rotation.x = baseSkullPitch * 0.55 + b * 0.025;

    leftLeg.legPivot.rotation.set(0.06, 0.16, -0.07);
    leftLeg.shinPivot.rotation.set(-0.08, 0, 0);
    leftLeg.footPivot.rotation.set(0.02, 0, 0.07);

    rightLeg.legPivot.rotation.set(-0.04, -0.14, 0.07);
    rightLeg.shinPivot.rotation.set(-0.06, 0, 0);
    rightLeg.footPivot.rotation.set(0.10, 0, -0.07);

    for (const arm of [leftArm, rightArm]) {
      const s = arm.side;
      arm.armPivot.rotation.set(0.06 + b * 0.025, 0, s * (0.24 + b * 0.02));
      arm.forearmPivot.rotation.set(0.36 + b * 0.03, 0, 0);
      for (let i = 0; i < 4; i++) arm.fingerPivots[i].rotation.x = 0.85;
      arm.fingerPivots[4].rotation.z = -s * 0.35;
    }
  }

  function applyWalkOrSprint(phase, isSprint) {
    const c = Math.sin(phase);
    const c2 = Math.cos(phase);
    const amp = isSprint ? 0.72 : 0.48;
    const kneeAmp = isSprint ? 1.02 : 0.72;
    const armAmp = isSprint ? 0.86 : 0.54;
    const lean = isSprint ? -0.26 : -0.10;

    // Slight rhythmic weight bob + pelvic sway/twist
    pelvisPivot.position.y = PELVIS_Y - 0.10 + Math.abs(c2) * (isSprint ? 0.22 : 0.12);
    pelvisPivot.rotation.y = -c * (isSprint ? 0.18 : 0.12);
    pelvisPivot.rotation.z = c * (isSprint ? 0.06 : 0.038);

    // Counter-rotating shoulders for real weighty bipedal gait
    torsoPivot.rotation.x = lean;
    torsoPivot.rotation.y = c * (isSprint ? 0.28 : 0.18);
    headPivot.rotation.y = -c * 0.10;
    skullGroup.rotation.x = baseSkullPitch * 0.45 - lean * 0.55;

    // Alternating legs (+X swings leg forward -Z; -X on shin bends knee back +Z!)
    const lSwing = c;
    const rSwing = -c;
    const lKnee = Math.max(0, c2) * kneeAmp + 0.06;
    const rKnee = Math.max(0, -c2) * kneeAmp + 0.06;

    leftLeg.legPivot.rotation.set(lSwing * amp, 0.08, -0.05);
    leftLeg.shinPivot.rotation.set(-lKnee, 0, 0);
    leftLeg.footPivot.rotation.set(-(lSwing * amp - lKnee) * 0.85, 0, 0.05);

    rightLeg.legPivot.rotation.set(rSwing * amp, -0.08, 0.05);
    rightLeg.shinPivot.rotation.set(-rKnee, 0, 0);
    rightLeg.footPivot.rotation.set(-(rSwing * amp - rKnee) * 0.85, 0, -0.05);

    // Counter-swinging heavy fists
    leftArm.armPivot.rotation.set(-c * armAmp + (isSprint ? 0.18 : 0), 0, -0.22);
    leftArm.forearmPivot.rotation.set((isSprint ? 1.05 : 0.52) + Math.max(0, -c) * 0.35, 0, 0);
    rightArm.armPivot.rotation.set(c * armAmp + (isSprint ? 0.18 : 0), 0, 0.22);
    rightArm.forearmPivot.rotation.set((isSprint ? 1.05 : 0.52) + Math.max(0, c) * 0.35, 0, 0);

    for (const arm of [leftArm, rightArm]) {
      for (let i = 0; i < 4; i++) arm.fingerPivots[i].rotation.x = 1.25;
      arm.fingerPivots[4].rotation.z = -arm.side * 0.45;
    }
  }

  function applyPunchPose(phase, hand = 'right') {
    const t = clamp(phase, 0, 1);
    const s = hand === 'left' ? -1 : 1;
    const pArm = hand === 'left' ? leftArm : rightArm;
    const gArm = hand === 'left' ? rightArm : leftArm;

    let wind = 0;
    let strike = 0;
    if (t < 0.32) {
      wind = smoothstep(0.0, 0.32, t);
    } else if (t < 0.58) {
      const k = smoothstep(0.32, 0.52, t);
      wind = 1.0 - k;
      strike = k;
    } else {
      strike = 1.0 - smoothstep(0.58, 1.0, t);
    }

    // Ry(-s * wind) pulls punching shoulder BACK (+Z); Ry(+s * strike) drives it FORWARD (-Z)!
    pelvisPivot.position.y = PELVIS_Y - 0.16 * (wind * 0.5 + strike);
    pelvisPivot.rotation.y = s * (-wind * 0.24 + strike * 0.26);
    torsoPivot.rotation.y = s * (-wind * 0.48 + strike * 0.56);
    torsoPivot.rotation.x = -0.06 + wind * 0.12 - strike * 0.26;
    skullGroup.rotation.x = baseSkullPitch * 0.45 + strike * 0.14;

    // Punching arm winds wide back then rockets STRAIGHT AHEAD (-Z) at chest/wall height!
    pArm.armPivot.rotation.set(
      lerp(0.10, -0.95, wind) + strike * 1.48,
      s * (-wind * 0.25 + strike * 0.22),
      s * lerp(0.28, 0.78, wind) * (1 - strike * 0.88)
    );
    pArm.forearmPivot.rotation.set(
      lerp(0.42, 1.15, wind) * (1 - strike * 0.86) + strike * 0.12,
      0,
      0
    );

    // Guarding off-arm braces counter-balance
    gArm.armPivot.rotation.set(0.38 + wind * 0.35 - strike * 0.55, 0, -s * (0.35 + strike * 0.48));
    gArm.forearmPivot.rotation.set(1.05, 0, 0);

    // Clenched fists
    for (const arm of [leftArm, rightArm]) {
      for (let i = 0; i < 4; i++) arm.fingerPivots[i].rotation.x = 1.55;
      arm.fingerPivots[4].rotation.z = -arm.side * 0.55;
    }

    // Solid wide lunge stance
    leftLeg.legPivot.rotation.set(s > 0 ? 0.36 * strike : -0.24 * strike, 0.14, -0.10);
    leftLeg.shinPivot.rotation.set(s > 0 ? -0.34 * strike : -0.08, 0, 0);
    leftLeg.footPivot.rotation.set(0, 0, 0.10);

    rightLeg.legPivot.rotation.set(s > 0 ? -0.24 * strike : 0.36 * strike, -0.14, 0.10);
    rightLeg.shinPivot.rotation.set(s > 0 ? -0.08 : -0.34 * strike, 0, 0);
    rightLeg.footPivot.rotation.set(0, 0, -0.10);
  }

  function applyKickPose(phase) {
    const t = clamp(phase, 0, 1);
    let draw = 0;
    let kick = 0;
    if (t < 0.28) {
      draw = smoothstep(0.0, 0.28, t);
    } else if (t < 0.54) {
      const k = smoothstep(0.28, 0.48, t);
      draw = 1.0 - k;
      kick = k;
    } else {
      kick = 1.0 - smoothstep(0.54, 1.0, t);
    }

    // Planted left leg supports entire colossal mass; torso tilts back counter-balancing kick!
    pelvisPivot.position.y = PELVIS_Y - 0.12 * kick;
    torsoPivot.rotation.x = draw * 0.12 + kick * 0.28;
    torsoPivot.rotation.y = kick * -0.22;
    skullGroup.rotation.x = baseSkullPitch * 0.35 - kick * 0.18;

    leftLeg.legPivot.rotation.set(-0.14 * kick, 0.18, -0.08);
    leftLeg.shinPivot.rotation.set(-0.08 * draw, 0, 0);
    leftLeg.footPivot.rotation.set(0.14 * kick, 0, 0.08);

    // Explosive iconic forward horizontal Right-Leg Gate Kick along -Z!
    rightLeg.legPivot.rotation.set(draw * 0.58 + kick * 1.48, -0.08, 0.05);
    rightLeg.shinPivot.rotation.set(draw * -1.18 + kick * -0.06, 0, 0);
    rightLeg.footPivot.rotation.set(draw * 0.32 + kick * 0.38, 0, 0);

    // Counter-balance arms flare outward
    leftArm.armPivot.rotation.set(-0.25 * kick + 0.25 * draw, 0, -0.58 - 0.32 * kick);
    leftArm.forearmPivot.rotation.set(0.65, 0, 0);
    rightArm.armPivot.rotation.set(-0.55 * kick, 0, 0.52 + 0.35 * kick);
    rightArm.forearmPivot.rotation.set(0.55, 0, 0);

    for (const arm of [leftArm, rightArm]) {
      for (let i = 0; i < 4; i++) arm.fingerPivots[i].rotation.x = 1.15;
    }
  }

  function applySteamPose(phase) {
    const t = clamp(phase, 0, 1);
    const roar = t < 0.22 ? smoothstep(0, 0.22, t) : t > 0.78 ? 1.0 - smoothstep(0.78, 1.0, t) : 1.0;
    const shake = Math.sin(t * Math.PI * 16.0) * 0.018 * roar;

    pelvisPivot.position.y = PELVIS_Y - 0.14 * roar;
    torsoPivot.rotation.x = 0.20 * roar + shake;
    torsoPivot.scale.set(1.0 + 0.055 * roar, 1.0 + 0.02 * roar, 1.0 + 0.06 * roar);
    headPivot.rotation.x = -0.32 * roar;
    skullGroup.rotation.x = baseSkullPitch * 0.2 + shake;

    leftLeg.legPivot.rotation.set(0.14 * roar, 0.24, -0.14 * roar);
    leftLeg.shinPivot.rotation.set(-0.18 * roar, 0, 0);
    rightLeg.legPivot.rotation.set(-0.10 * roar, -0.24, 0.14 * roar);
    rightLeg.shinPivot.rotation.set(-0.16 * roar, 0, 0);

    // Arms flare powerfully wide & back roaring!
    leftArm.armPivot.rotation.set(-0.42 * roar, 0, -0.26 - 0.92 * roar);
    leftArm.forearmPivot.rotation.set(0.78 * roar, 0, 0);
    rightArm.armPivot.rotation.set(-0.42 * roar, 0, 0.26 + 0.92 * roar);
    rightArm.forearmPivot.rotation.set(0.78 * roar, 0, 0);
    for (const arm of [leftArm, rightArm]) {
      for (let i = 0; i < 4; i++) arm.fingerPivots[i].rotation.x = 0.45 * (1 - roar);
    }
  }

  /**
   * Automatic Ground Clamp: shifts bodyRoot.y so lowest planted foot sole marker
   * sits strictly flat at group-local y = 0.000 (zero floating, zero sinking!).
   */
  function clampFeetToGround() {
    bodyRoot.updateMatrixWorld(true);
    const baseWorldY = group.position.y;
    let lowestLocalY = Infinity;
    for (const leg of [leftLeg, rightLeg]) {
      for (const m of leg.soleMarkers) {
        m.getWorldPosition(_tmpW);
        const ly = _tmpW.y - baseWorldY;
        if (ly < lowestLocalY) lowestLocalY = ly;
      }
    }
    if (Number.isFinite(lowestLocalY)) {
      bodyRoot.position.y = clamp(-lowestLocalY, -0.95, 0.45);
    }
  }

  function setAction(name = 'idle', phase = 0, options = {}) {
    currentAction = name;
    currentPhase = phase;
    if (options && options.hand) lastPunchHand = options.hand;

    resetAllRotations();

    switch (name) {
      case 'grip':
        applyGripPose(phase);
        break;
      case 'walk':
        applyWalkOrSprint(phase, false);
        break;
      case 'sprint':
        applyWalkOrSprint(phase, true);
        break;
      case 'punch':
        applyPunchPose(phase, lastPunchHand);
        break;
      case 'kick':
        applyKickPose(phase);
        break;
      case 'steam':
        applySteamPose(phase);
        break;
      case 'idle':
      default:
        applyIdlePose(phase);
        break;
    }

    clampFeetToGround();
    group.updateMatrixWorld(true);
  }

  // Backward-compatible update(time) (used when standalone or in 'grip' idle)
  function update(time = 0) {
    if (currentAction === 'grip' || currentAction === 'idle') {
      setAction(currentAction, time);
    } else {
      setAction(currentAction, currentPhase);
    }
  }

  // Direction Titan faces in world space (local -Z rotated by group.quaternion)
  function getForwardDir(out = new THREE.Vector3()) {
    return out.set(0, 0, -1).applyQuaternion(group.quaternion).normalize();
  }

  // Exact world strike point for punches, kicks, or steam blast
  function getImpactPoint(action = currentAction, out = new THREE.Vector3()) {
    group.updateMatrixWorld(true);
    if (action === 'kick') {
      return rightLeg.kickStrikePoint.getWorldPosition(out);
    }
    if (action === 'steam') {
      return out.set(0, 6.2, 0).applyMatrix4(group.matrixWorld);
    }
    const arm = lastPunchHand === 'left' ? leftArm : rightArm;
    return arm.strikePoint.getWorldPosition(out);
  }

  // Exact world 1st-person Titan POV eye position inside brow facing forward
  function getEyeWorldPos(out = new THREE.Vector3()) {
    group.updateMatrixWorld(true);
    return eyeAnchor.getWorldPosition(out);
  }

  // Initialize exact canonical starting pose: gripping Shiganshina breach piers!
  setAction('grip', 0);
  getSteamWorldAnchors();

  // Compute Exact Vertex Bounding Box & Stats in starting 'grip' pose
  const exactMin = new THREE.Vector3(Infinity, Infinity, Infinity);
  const exactMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const _bv = new THREE.Vector3();
  let meshCount = 0;
  let triCount = 0;
  group.traverse((obj) => {
    if (obj.isMesh) {
      meshCount++;
      const g = obj.geometry;
      if (g.index) triCount += g.index.count / 3;
      else if (g.attributes.position) triCount += g.attributes.position.count / 3;
      const pos = g.attributes.position;
      if (pos) {
        for (let i = 0; i < pos.count; i++) {
          _bv.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
          exactMin.min(_bv);
          exactMax.max(_bv);
        }
      }
    }
  });

  const stats = {
    version: 'V4-Articulated-Fused-SSS',
    position: { ...titanPos },
    facing: '-Z (North into Shiganshina)',
    actions: ['grip', 'idle', 'walk', 'sprint', 'punch', 'kick', 'steam'],
    meshCount,
    triangles: Math.round(triCount),
    boundingBox: {
      min: { x: +exactMin.x.toFixed(3), y: +exactMin.y.toFixed(3), z: +exactMin.z.toFixed(3) },
      max: { x: +exactMax.x.toFixed(3), y: +exactMax.y.toFixed(3), z: +exactMax.z.toFixed(3) },
      height: +(exactMax.y - exactMin.y).toFixed(3),
    },
    steamAnchorCount: dynamicSteamNodes.length,
  };

  return {
    group,
    update,
    setAction,
    getForwardDir,
    getImpactPoint,
    getEyeWorldPos,
    getSteamWorldAnchors,
    steamAnchors,
    stats,
  };
}
