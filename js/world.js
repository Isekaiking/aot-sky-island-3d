import * as THREE from 'three';
import { CONFIG, getTerrainHeight } from './config.js';

// Deterministic seeded PRNG so layout is 100% reproducible across renders
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth 2D value noise for organic cliffs, terrain rim, and forest clusters
function hash2(ix, iz, seed = 1337) {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise2D(x, z, seed = 1337) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x, z, octaves = 4, seed = 1337) {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += amp * noise2D(x * freq, z * freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return val / norm;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Distance from point (px, pz) to a polyline of {x, z} or Vector2/3
function distToPolyline(px, pz, pts) {
  let bestSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i].x, az = pts[i].z;
    const bx = pts[i + 1].x, bz = pts[i + 1].z;
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz || 1e-6;
    const t = clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1);
    const cx = ax + dx * t - px;
    const cz = az + dz * t - pz;
    const dSq = cx * cx + cz * cz;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

// Organic sky-island rim radius — protects all 4 cardinal districts + Titan ground
function getIslandRimRadius(theta) {
  const base = CONFIG.R_ISLAND;
  const scallop =
    Math.sin(theta * 3 + 0.4) * 2.2 +
    Math.cos(theta * 5 - 0.8) * 1.6 +
    Math.sin(theta * 9 + 1.1) * 1.1 +
    Math.cos(theta * 14 - 0.3) * 0.65;
  // Subtle outward bulge at the 4 cardinals (especially +Z South behind Titan)
  const cardinalBoost = Math.pow(Math.abs(Math.cos(theta * 2)), 2) * 2.2;
  const southFactor = Math.pow(Math.max(0, Math.sin(theta)), 4) * 3.8;
  return base + scallop + cardinalBoost + southFactor;
}

// Safe texture repeat helper without modifying shared source image
function prepTex(tex, isSRGB = false) {
  if (!tex) return null;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// Ensure outward/positive signed volume or face normal alignment on custom BufferGeometry
function buildCurvedWallGeometry(cx, cz, radius, thickness, height, startAngle, endAngle, segs, options = {}) {
  const halfT = thickness * 0.5;
  const flare = options.flare !== undefined ? options.flare : 0.42;
  const flareH = options.flareH !== undefined ? options.flareH : 1.5;
  const uvScaleU = options.uvScaleU !== undefined ? options.uvScaleU : 0.14;
  const uvScaleV = options.uvScaleV !== undefined ? options.uvScaleV : 0.18;
  const capEnds = !!options.capEnds;

  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  const pushQuad = (a, b, c, d, ua, ub, uc, ud, ca, cb, cc, cd) => {
    const baseIdx = positions.length / 3;
    positions.push(
      a[0], a[1], a[2],
      b[0], b[1], b[2],
      c[0], c[1], c[2],
      d[0], d[1], d[2]
    );
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1], ud[0], ud[1]);
    colors.push(
      ca[0], ca[1], ca[2],
      cb[0], cb[1], cb[2],
      cc[0], cc[1], cc[2],
      cd[0], cd[1], cd[2]
    );
    indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3);
  };

  // Subtle vertex color AO: damp mossy plinth base -> crisp sunlit limestone crest
  const cBase = [0.76, 0.77, 0.71];
  const cMid = [0.97, 0.96, 0.93];
  const cTop = [1.0, 0.98, 0.94];
  const cWalk = [0.90, 0.89, 0.86];

  const yEmbed = -0.35; // firmly embedded below y=0

  let arcLen = 0;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const a0 = startAngle + (endAngle - startAngle) * t0;
    const a1 = startAngle + (endAngle - startAngle) * t1;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const segArc = Math.abs(endAngle - startAngle) * radius / segs;
    const u0 = arcLen * uvScaleU;
    const u1 = (arcLen + segArc) * uvScaleU;
    arcLen += segArc;

    const rOutBase = radius + halfT + flare;
    const rOutMid = radius + halfT;
    const rInBase = radius - halfT - flare * 0.65;
    const rInMid = radius - halfT;

    // Outer face: lower battered plinth (normal points outward)
    pushQuad(
      [cx + c0 * rOutBase, yEmbed, cz + s0 * rOutBase],
      [cx + c0 * rOutMid, flareH, cz + s0 * rOutMid],
      [cx + c1 * rOutMid, flareH, cz + s1 * rOutMid],
      [cx + c1 * rOutBase, yEmbed, cz + s1 * rOutBase],
      [u0, 0], [u0, (flareH - yEmbed) * uvScaleV], [u1, (flareH - yEmbed) * uvScaleV], [u1, 0],
      cBase, cMid, cMid, cBase
    );
    // Outer face: upper vertical masonry wall
    pushQuad(
      [cx + c0 * rOutMid, flareH, cz + s0 * rOutMid],
      [cx + c0 * rOutMid, height, cz + s0 * rOutMid],
      [cx + c1 * rOutMid, height, cz + s1 * rOutMid],
      [cx + c1 * rOutMid, flareH, cz + s1 * rOutMid],
      [u0, (flareH - yEmbed) * uvScaleV], [u0, (height - yEmbed) * uvScaleV],
      [u1, (height - yEmbed) * uvScaleV], [u1, (flareH - yEmbed) * uvScaleV],
      cMid, cTop, cTop, cMid
    );

    // Inner face: lower plinth (normal points inward)
    pushQuad(
      [cx + c1 * rInBase, yEmbed, cz + s1 * rInBase],
      [cx + c1 * rInMid, flareH, cz + s1 * rInMid],
      [cx + c0 * rInMid, flareH, cz + s0 * rInMid],
      [cx + c0 * rInBase, yEmbed, cz + s0 * rInBase],
      [u1, 0], [u1, (flareH - yEmbed) * uvScaleV], [u0, (flareH - yEmbed) * uvScaleV], [u0, 0],
      cBase, cMid, cMid, cBase
    );
    // Inner face: upper vertical masonry wall
    pushQuad(
      [cx + c1 * rInMid, flareH, cz + s1 * rInMid],
      [cx + c1 * rInMid, height, cz + s1 * rInMid],
      [cx + c0 * rInMid, height, cz + s0 * rInMid],
      [cx + c0 * rInMid, flareH, cz + s0 * rInMid],
      [u1, (flareH - yEmbed) * uvScaleV], [u1, (height - yEmbed) * uvScaleV],
      [u0, (height - yEmbed) * uvScaleV], [u0, (flareH - yEmbed) * uvScaleV],
      cMid, cTop, cTop, cMid
    );

    // Top parapet walkway (normal points +Y)
    pushQuad(
      [cx + c0 * rOutMid, height, cz + s0 * rOutMid],
      [cx + c0 * rInMid, height, cz + s0 * rInMid],
      [cx + c1 * rInMid, height, cz + s1 * rInMid],
      [cx + c1 * rOutMid, height, cz + s1 * rOutMid],
      [u0, 0], [u0, thickness * uvScaleU], [u1, thickness * uvScaleU], [u1, 0],
      cWalk, cWalk, cWalk, cWalk
    );
  }

  if (capEnds) {
    // Cap startAngle end (tangent points along +angle)
    const addCap = (angle, flip) => {
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const rIn = radius - halfT;
      const rOut = radius + halfT;
      const p0 = [cx + ca * rIn, yEmbed, cz + sa * rIn];
      const p1 = [cx + ca * rOut, yEmbed, cz + sa * rOut];
      const p2 = [cx + ca * rOut, height, cz + sa * rOut];
      const p3 = [cx + ca * rIn, height, cz + sa * rIn];
      if (flip) {
        pushQuad(p0, p1, p2, p3, [0, 0], [thickness * uvScaleU, 0], [thickness * uvScaleU, height * uvScaleV], [0, height * uvScaleV], cBase, cBase, cTop, cTop);
      } else {
        pushQuad(p1, p0, p3, p2, [thickness * uvScaleU, 0], [0, 0], [0, height * uvScaleV], [thickness * uvScaleU, height * uvScaleV], cBase, cBase, cTop, cTop);
      }
    };
    addCap(startAngle, endAngle > startAngle);
    addCap(endAngle, endAngle <= startAngle);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Build combined medieval house body geometry (with triangular gable walls at ±Z!)
function createHouseBodyGeometry() {
  // Base spans x ∈ [-0.5, 0.5], z ∈ [-0.5, 0.5], y ∈ [-0.08, 1.0]
  // Plus front/back triangular gables reaching ridge y = 1.62
  const positions = [];
  const uvs = [];
  const indices = [];

  const quad = (p0, p1, p2, p3, u0, u1, u2, u3) => {
    const idx = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(...u0, ...u1, ...u2, ...u3);
    indices.push(idx, idx + 1, idx + 2, idx, idx + 2, idx + 3);
  };
  const tri = (p0, p1, p2, u0, u1, u2) => {
    const idx = positions.length / 3;
    positions.push(...p0, ...p1, ...p2);
    uvs.push(...u0, ...u1, ...u2);
    indices.push(idx, idx + 1, idx + 2);
  };

  const y0 = -0.08, y1 = 1.0, yr = 1.62;
  // +Z Front
  quad([-0.5, y0, 0.5], [0.5, y0, 0.5], [0.5, y1, 0.5], [-0.5, y1, 0.5], [0, 0], [1, 0], [1, 1], [0, 1]);
  tri([-0.5, y1, 0.5], [0.5, y1, 0.5], [0, yr, 0.5], [0, 0.5], [1, 0.5], [0.5, 1.0]);
  // -Z Back
  quad([0.5, y0, -0.5], [-0.5, y0, -0.5], [-0.5, y1, -0.5], [0.5, y1, -0.5], [0, 0], [1, 0], [1, 1], [0, 1]);
  tri([0.5, y1, -0.5], [-0.5, y1, -0.5], [0, yr, -0.5], [0, 0.5], [1, 0.5], [0.5, 1.0]);
  // +X Right
  quad([0.5, y0, 0.5], [0.5, y0, -0.5], [0.5, y1, -0.5], [0.5, y1, 0.5], [0, 0], [1, 0], [1, 1], [0, 1]);
  // -X Left
  quad([-0.5, y0, -0.5], [-0.5, y0, 0.5], [-0.5, y1, 0.5], [-0.5, y1, -0.5], [0, 0], [1, 0], [1, 1], [0, 1]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Matching pitched terracotta gabled roof with generous eaves overhang
function createHouseRoofGeometry() {
  const ox = 0.61; // overhang past 0.5
  const oz = 0.59;
  const ye = 0.92; // eaves slightly overlap top of wall
  const yr = 1.66; // ridge peak slightly above gable tip

  const positions = [];
  const uvs = [];
  const indices = [];

  const quad = (p0, p1, p2, p3, u0, u1, u2, u3) => {
    const idx = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(...u0, ...u1, ...u2, ...u3);
    indices.push(idx, idx + 1, idx + 2, idx, idx + 2, idx + 3);
  };

  // +X roof slope (normal +X, +Y)
  quad([ox, ye, oz], [ox, ye, -oz], [0, yr, -oz], [0, yr, oz], [0, 0], [1.4, 0], [1.4, 1.0], [0, 1.0]);
  // -X roof slope (normal -X, +Y)
  quad([-ox, ye, -oz], [-ox, ye, oz], [0, yr, oz], [0, yr, -oz], [0, 0], [1.4, 0], [1.4, 1.0], [0, 1.0]);
  // Subtle underside eaves caps so upward shots never see holes
  quad([ox, ye, -oz], [ox, ye, oz], [0, yr - 0.05, oz], [0, yr - 0.05, -oz], [0, 0], [1, 0], [1, 1], [0, 1]);
  quad([-ox, ye, oz], [-ox, ye, -oz], [0, yr - 0.05, -oz], [0, yr - 0.05, oz], [0, 0], [1, 0], [1, 1], [0, 1]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Realistic 4-tier asymmetric spruce needle-bough geometry with vertex color AO!
function createSpruceFoliageGeometry() {
  const pos = [];
  const uv = [];
  const col = [];
  const idx = [];

  const addWhorl = (r, h, yBottom, segs, twist, leanX, leanZ, coreShade, tipShade, seed) => {
    const apex = [leanX, yBottom + h, leanZ];
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + twist;
      // Organic scalloped needle-bough lobes
      const lobe = 0.78 + 0.38 * hash2(i, seed, 881);
      const droop = (lobe - 0.92) * -0.22;
      pts.push({
        x: Math.cos(a) * r * lobe + leanX * 0.25,
        y: yBottom + droop,
        z: Math.sin(a) * r * lobe + leanZ * 0.25,
      });
    }
    const cTip = [0.95 * tipShade, 1.04 * tipShade, 0.88 * tipShade];
    const cMid = [0.80 * coreShade, 0.88 * coreShade, 0.74 * coreShade];
    const cUnder = [0.46 * coreShade, 0.54 * coreShade, 0.44 * coreShade];

    for (let i = 0; i < segs; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % segs];
      // Upper feathery needle slope (CCW viewed from outside)
      const base = pos.length / 3;
      pos.push(p1.x, p1.y, p1.z, p0.x, p0.y, p0.z, apex[0], apex[1], apex[2]);
      uv.push(1, 0, 0, 0, 0.5, 1);
      col.push(...cMid, ...cMid, ...cTip);
      idx.push(base, base + 1, base + 2);
      // Dark shadowed underside skirt cap
      const cb = pos.length / 3;
      pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, leanX * 0.2, yBottom + 0.12, leanZ * 0.2);
      uv.push(0, 0, 1, 0, 0.5, 0.5);
      col.push(...cUnder, ...cUnder, ...cUnder);
      idx.push(cb, cb + 1, cb + 2);
    }
  };

  addWhorl(1.26, 1.55, 0.95, 9, 0.12, 0.04, -0.03, 0.76, 0.92, 11);
  addWhorl(0.98, 1.48, 1.82, 9, 0.58, -0.03, 0.04, 0.85, 0.98, 23);
  addWhorl(0.72, 1.36, 2.66, 8, 1.05, 0.05, 0.02, 0.94, 1.05, 37);
  addWhorl(0.45, 1.28, 3.42, 7, 1.62, -0.02, -0.03, 1.00, 1.12, 53);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Crossed low-poly grass tuft geometry (height 0.45..0.60, rooted at y=0 for zero-slide wind sway)
function createGrassTuftGeometry() {
  const pos = [];
  const uv = [];
  const col = [];
  const idx = [];
  const blades = [
    { ang: 0.0, h: 0.52, w: 0.16, bend: 0.12 },
    { ang: 1.08, h: 0.44, w: 0.14, bend: 0.10 },
    { ang: 2.15, h: 0.58, w: 0.15, bend: 0.14 },
  ];
  for (const b of blades) {
    const ca = Math.cos(b.ang), sa = Math.sin(b.ang);
    const px = -sa * b.w * 0.5, pz = ca * b.w * 0.5;
    const base = pos.length / 3;
    pos.push(
      -px, -0.02, -pz,
      px, -0.02, pz,
      ca * b.bend, b.h, sa * b.bend
    );
    uv.push(0, 0, 1, 0, 0.5, 1);
    col.push(0.45, 0.54, 0.34, 0.45, 0.54, 0.34, 0.96, 1.04, 0.72);
    idx.push(base, base + 1, base + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Helper: wire tangent-space normalMap when provided, fallback safely to bumpMap
function applyReliefMaps(opts, normalTex, bumpTex, nx, ny, bumpScale) {
  if (normalTex) {
    opts.normalMap = normalTex;
    opts.normalScale = new THREE.Vector2(nx, ny);
  } else if (bumpTex) {
    opts.bumpMap = bumpTex;
    opts.bumpScale = bumpScale;
  }
  return opts;
}

// Helper: world-space triplanar cliff projection + ledge moss + cool slate crevice overhangs
function applyTriplanarCliffShader(mat) {
  mat.customProgramCacheKey = () => 'aot_triplanar_cliff_v2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTriWorldPos;
        varying vec3 vTriWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 triWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          triWp = instanceMatrix * triWp;
        #endif
        triWp = modelMatrix * triWp;
        vTriWorldPos = triWp.xyz;
        mat3 triNm = mat3( modelMatrix );
        #ifdef USE_INSTANCING
          triNm = triNm * mat3( instanceMatrix );
        #endif
        vTriWorldNormal = normalize( triNm * objectNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTriWorldPos;
        varying vec3 vTriWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec3 triW = abs( normalize( vTriWorldNormal ) );
          triW = pow( triW, vec3( 4.0 ) );
          triW /= max( triW.x + triW.y + triW.z, 0.0001 );
          float sNear = 0.042;
          float sFar = 0.011;
          vec3 cX = texture2D( map, vTriWorldPos.zy * sNear ).rgb;
          vec3 cY = texture2D( map, vTriWorldPos.xz * sNear ).rgb;
          vec3 cZ = texture2D( map, vTriWorldPos.xy * sNear ).rgb;
          vec3 rockNear = cX * triW.x + cY * triW.y + cZ * triW.z;

          vec3 mX = texture2D( map, vTriWorldPos.zy * sFar + vec2( 0.37, 0.19 ) ).rgb;
          vec3 mY = texture2D( map, vTriWorldPos.xz * sFar + vec2( 0.13, 0.41 ) ).rgb;
          vec3 mZ = texture2D( map, vTriWorldPos.xy * sFar + vec2( 0.53, 0.27 ) ).rgb;
          vec3 rockFar = mX * triW.x + mY * triW.y + mZ * triW.z;
          vec3 rockCol = mix( rockNear, rockFar, 0.34 );

          vec3 wn = normalize( vTriWorldNormal );
          // Subtle ledge moss/lichen on flatter upward rock shelves
          float mossNoise = fract( sin( dot( floor( vTriWorldPos.xz * 0.28 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
          float mossMask = smoothstep( 0.30, 0.72, wn.y ) * smoothstep( -14.0, -1.0, vTriWorldPos.y ) * ( 0.55 + 0.45 * mossNoise );
          rockCol = mix( rockCol, vec3( 0.22, 0.30, 0.14 ), mossMask * 0.62 );

          // Cool slate-blue atmospheric overhang crevice shading (keeps readable rock relief!)
          float overhang = smoothstep( -0.05, -0.78, wn.y );
          rockCol = mix( rockCol, rockCol * vec3( 0.72, 0.78, 0.88 ), overhang * 0.48 );

          diffuseColor.rgb *= rockCol;
        #endif`
      );
  };
  return mat;
}

// Helper: gentle vertex wind sway rooted at y<=0 (zero sliding!)
function applyWindSwayShader(mat, windUniforms, strength = 1.0) {
  mat.customProgramCacheKey = () => `aot_wind_sway_v2_${strength.toFixed(2)}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 swayWp = vec4( 0.0, 0.0, 0.0, 1.0 );
        #ifdef USE_INSTANCING
          swayWp = instanceMatrix * swayWp;
        #endif
        swayWp = modelMatrix * swayWp;
        float swayPhase = swayWp.x * 0.13 + swayWp.z * 0.11;
        float swayH = clamp( transformed.y * 0.30, 0.0, 1.2 );
        float swayAmt = swayH * swayH * ${strength.toFixed(3)};
        transformed.x += sin( uWindTime * 1.35 + swayPhase ) * 0.095 * swayAmt
                       + sin( uWindTime * 2.75 + swayPhase * 1.9 + transformed.y ) * 0.025 * swayAmt;
        transformed.z += cos( uWindTime * 1.12 + swayPhase * 1.4 ) * 0.070 * swayAmt;`
      );
  };
  return mat;
}

// Build smooth river ribbon lying slightly above terrain with continuous arc UVs
function buildRiverRibbon(points, widthAtT, yOffset, samples = 84) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(p.x, yOffset, p.z)),
    false,
    'centripetal',
    0.5
  );
  const totalLen = curve.getLength();
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pt = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const rightX = -tan.z;
    const rightZ = tan.x;
    const rLen = Math.hypot(rightX, rightZ) || 1;
    const nx = rightX / rLen;
    const nz = rightZ / rLen;
    const halfW = widthAtT(t) * 0.5;

    positions.push(pt.x - nx * halfW, pt.y, pt.z - nz * halfW);
    positions.push(pt.x + nx * halfW, pt.y, pt.z + nz * halfW);

    const vCoord = t * totalLen * 0.12;
    uvs.push(0, vCoord, 1, vCoord);

    if (i < samples) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Normal +Y
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geometry: geo, sampledPoints: curve.getPoints(samples) };
}

// Build smooth curving waterfall sheet plunging from sky island rim into clouds below
function buildWaterfallSheet(startX, startZ, dirX, dirZ, topWidth, bottomWidth, dropHeight, curveOut = 4.2, segY = 26) {
  const dirLen = Math.hypot(dirX, dirZ) || 1;
  const dx = dirX / dirLen;
  const dz = dirZ / dirLen;
  const rx = -dz;
  const rz = dx;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY;
    // Smooth parabolic overhang crest lip matching river surface y = 0.06
    const out = curveOut * Math.pow(v, 0.42);
    const y = 0.06 - dropHeight * Math.pow(v, 1.12);
    const w = (topWidth + (bottomWidth - topWidth) * Math.pow(v, 0.85)) * 0.5;
    const cx = startX + dx * out;
    const cz = startZ + dz * out;

    // Subtle curved cross-section across width
    const segX = 6;
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const s = (u - 0.5) * 2.0; // -1..1
      const archOut = (1 - s * s) * (0.45 + v * 1.1);
      positions.push(
        cx + rx * s * w + dx * archOut,
        y,
        cz + rz * s * w + dz * archOut
      );
      uvs.push(u, v * 2.4);
    }
  }

  const row = 7;
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < 6; ix++) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // Front-outward normal facing along +dir
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Build a craggy floating satellite rock islet with grass cap & hanging roots
function buildSatelliteIslet(radius, depth, seed, cliffMat, grassMat, vineMat, trunkMat, foliageMat) {
  const g = new THREE.Group();
  const angSegs = 22;
  const radRings = 5;
  const vRings = 7;
  const rimR = [];
  for (let i = 0; i < angSegs; i++) {
    const a = (i / angSegs) * Math.PI * 2;
    const n = 0.8 + 0.36 * fbm2D(Math.cos(a) * 1.8, Math.sin(a) * 1.8, 3, seed);
    rimR.push(radius * n);
  }

  // Top grass cap
  const tPos = [0, 0.35, 0];
  const tUv = [0.5, 0.5];
  const tIdx = [];
  for (let r = 1; r <= radRings; r++) {
    const rf = r / radRings;
    for (let i = 0; i < angSegs; i++) {
      const a = (i / angSegs) * Math.PI * 2;
      const rr = rimR[i] * rf;
      const h = (1 - rf * rf) * 0.45 + (noise2D(Math.cos(a) * 3, Math.sin(a) * 3, seed + 5) - 0.5) * 0.25 * (1 - rf * 0.5);
      tPos.push(Math.cos(a) * rr, h, Math.sin(a) * rr);
      tUv.push(Math.cos(a) * rf * 0.5 + 0.5, Math.sin(a) * rf * 0.5 + 0.5);
    }
  }
  for (let i = 0; i < angSegs; i++) {
    const i1 = (i + 1) % angSegs;
    tIdx.push(0, 1 + i1, 1 + i);
  }
  for (let r = 1; r < radRings; r++) {
    const row0 = 1 + (r - 1) * angSegs;
    const row1 = 1 + r * angSegs;
    for (let i = 0; i < angSegs; i++) {
      const i1 = (i + 1) % angSegs;
      tIdx.push(row0 + i, row0 + i1, row1 + i);
      tIdx.push(row0 + i1, row1 + i1, row1 + i);
    }
  }
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  topGeo.setIndex(tIdx);
  topGeo.computeVertexNormals();
  const topMesh = new THREE.Mesh(topGeo, grassMat);
  topMesh.receiveShadow = true;
  g.add(topMesh);

  // Craggy underside cone matching rim edge
  const cPos = [];
  const cUv = [];
  const cCol = [];
  const cIdx = [];
  const outerRingStart = 1 + (radRings - 1) * angSegs;
  for (let v = 0; v <= vRings; v++) {
    const vf = v / vRings;
    const taper = Math.pow(1 - vf, 0.78);
    for (let i = 0; i < angSegs; i++) {
      const a = (i / angSegs) * Math.PI * 2;
      const topX = tPos[(outerRingStart + i) * 3];
      const topY = tPos[(outerRingStart + i) * 3 + 1];
      const topZ = tPos[(outerRingStart + i) * 3 + 2];
      const shelf = 1 + Math.sin(vf * Math.PI * 4.0) * 0.08 * (1 - vf);
      const jitter = 0.85 + 0.3 * noise2D(Math.cos(a) * 2.5 + vf * 2.1, Math.sin(a) * 2.5 - vf * 1.4, seed + 17);
      const rr = vf === 0 ? Math.hypot(topX, topZ) : Math.hypot(topX, topZ) * taper * shelf * jitter;
      const y = vf === 0 ? topY : topY - depth * Math.pow(vf, 1.08);
      cPos.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
      cUv.push((i / angSegs) * 2.5, vf * 1.8);
      const shade = 0.55 + 0.45 * (1 - vf);
      cCol.push(shade * (0.95 + 0.08 * Math.sin(vf * 11)), shade * 0.92, shade * 0.85);
    }
  }
  for (let v = 0; v < vRings; v++) {
    for (let i = 0; i < angSegs; i++) {
      const i1 = (i + 1) % angSegs;
      const a = v * angSegs + i;
      const b = v * angSegs + i1;
      const c = (v + 1) * angSegs + i;
      const d = (v + 1) * angSegs + i1;
      cIdx.push(a, b, c, b, d, c);
    }
  }
  const botGeo = new THREE.BufferGeometry();
  botGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  botGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
  botGeo.setAttribute('color', new THREE.Float32BufferAttribute(cCol, 3));
  botGeo.setIndex(cIdx);
  botGeo.computeVertexNormals();
  const botMesh = new THREE.Mesh(botGeo, cliffMat);
  botMesh.castShadow = true;
  botMesh.receiveShadow = true;
  g.add(botMesh);

  // Tiny hanging roots/vines under the rim
  const rng = createRng(seed + 101);
  const vineCount = Math.max(4, Math.floor(radius * 0.7));
  for (let i = 0; i < vineCount; i++) {
    const a = rng() * Math.PI * 2;
    const rr = rimR[Math.floor(rng() * angSegs)] * (0.65 + rng() * 0.25);
    const len = 3.5 + rng() * depth * 0.55;
    const vGeo = new THREE.CylinderGeometry(0.08, 0.02, len, 5);
    const vine = new THREE.Mesh(vGeo, vineMat);
    vine.position.set(Math.cos(a) * rr, -len * 0.5, Math.sin(a) * rr);
    vine.rotation.z = (rng() - 0.5) * 0.14;
    vine.rotation.x = (rng() - 0.5) * 0.14;
    g.add(vine);
  }

  // Handful of tiny pine trees on top cap
  if (radius >= 8.0) {
    const treeCount = Math.floor(radius * 0.45);
    const tGeo = new THREE.CylinderGeometry(0.09, 0.14, 0.9, 5);
    const cGeo = new THREE.ConeGeometry(0.65, 2.3, 6);
    for (let i = 0; i < treeCount; i++) {
      const a = rng() * Math.PI * 2;
      const rr = (0.18 + rng() * 0.45) * radius;
      const sc = 0.7 + rng() * 0.65;
      const tx = Math.cos(a) * rr;
      const tz = Math.sin(a) * rr;
      const trunk = new THREE.Mesh(tGeo, trunkMat);
      trunk.scale.setScalar(sc);
      trunk.position.set(tx, 0.45 * sc + 0.2, tz);
      g.add(trunk);
      const cone = new THREE.Mesh(cGeo, foliageMat);
      cone.scale.setScalar(sc);
      cone.position.set(tx, 1.55 * sc + 0.2, tz);
      cone.castShadow = true;
      g.add(cone);
    }
  }
  return g;
}

// Helper to push matrix safely into instanced array
function pushInst(arr, x, y, z, rx, ry, rz, sx, sy, sz, colorHex) {
  arr.push({ x, y, z, rx, ry, rz, sx, sy, sz, colorHex });
}

function createInstancedMesh(geo, mat, items, castShadow = true, receiveShadow = true) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rx, it.ry, it.rz);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (it.colorHex !== undefined) {
      color.setHex(it.colorHex);
      mesh.setColorAt(i, color);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

// District definitions matching exact Attack on Titan canon geometry
function getDistrictDefs() {
  return [
    // Wall Maria (R=96.0)
    { id: 'shiganshina', name: 'Shiganshina', wall: 'Maria', parentR: CONFIG.R_MARIA, radius: CONFIG.SHIG_RADIUS, cx: 0, cz: CONFIG.R_MARIA, dirAngle: Math.PI / 2, breached: true },
    { id: 'maria_north', name: 'Maria North', wall: 'Maria', parentR: CONFIG.R_MARIA, radius: CONFIG.MARIA_DIST_R, cx: 0, cz: -CONFIG.R_MARIA, dirAngle: -Math.PI / 2, breached: false },
    { id: 'maria_east', name: 'Maria East', wall: 'Maria', parentR: CONFIG.R_MARIA, radius: CONFIG.MARIA_DIST_R, cx: CONFIG.R_MARIA, cz: 0, dirAngle: 0, breached: false },
    { id: 'maria_west', name: 'Maria West', wall: 'Maria', parentR: CONFIG.R_MARIA, radius: CONFIG.MARIA_DIST_R, cx: -CONFIG.R_MARIA, cz: 0, dirAngle: Math.PI, breached: false },

    // Wall Rose (R=76.0)
    { id: 'trost', name: 'Trost', wall: 'Rose', parentR: CONFIG.R_ROSE, radius: CONFIG.ROSE_DIST_R, cx: 0, cz: CONFIG.R_ROSE, dirAngle: Math.PI / 2, breached: false },
    { id: 'utopia', name: 'Utopia', wall: 'Rose', parentR: CONFIG.R_ROSE, radius: CONFIG.ROSE_DIST_R, cx: 0, cz: -CONFIG.R_ROSE, dirAngle: -Math.PI / 2, breached: false },
    { id: 'karanes', name: 'Karanes', wall: 'Rose', parentR: CONFIG.R_ROSE, radius: CONFIG.ROSE_DIST_R, cx: CONFIG.R_ROSE, cz: 0, dirAngle: 0, breached: false },
    { id: 'klorva', name: 'Klorva', wall: 'Rose', parentR: CONFIG.R_ROSE, radius: CONFIG.ROSE_DIST_R, cx: -CONFIG.R_ROSE, cz: 0, dirAngle: Math.PI, breached: false },

    // Wall Sina (R=50.0)
    { id: 'ehrmich', name: 'Ehrmich', wall: 'Sina', parentR: CONFIG.R_SINA, radius: CONFIG.SINA_DIST_R, cx: 0, cz: CONFIG.R_SINA, dirAngle: Math.PI / 2, breached: false },
    { id: 'orvud', name: 'Orvud', wall: 'Sina', parentR: CONFIG.R_SINA, radius: CONFIG.SINA_DIST_R, cx: 0, cz: -CONFIG.R_SINA, dirAngle: -Math.PI / 2, breached: false },
    { id: 'stohess', name: 'Stohess', wall: 'Sina', parentR: CONFIG.R_SINA, radius: CONFIG.SINA_DIST_R, cx: CONFIG.R_SINA, cz: 0, dirAngle: 0, breached: false },
    { id: 'yarckel', name: 'Yarckel', wall: 'Sina', parentR: CONFIG.R_SINA, radius: CONFIG.SINA_DIST_R, cx: -CONFIG.R_SINA, cz: 0, dirAngle: Math.PI, breached: false },
  ];
}

// Compute district local coordinates (u = tangential across gate, v = outward from parent wall)
function isInsideDistrict(px, pz, d, pad = 0) {
  const dx = px - d.cx;
  const dz = pz - d.cz;
  const dirX = Math.cos(d.dirAngle);
  const dirZ = Math.sin(d.dirAngle);
  const v = dx * dirX + dz * dirZ;
  if (v < -pad) return false;
  return Math.hypot(dx, dz) <= d.radius + pad;
}

export function buildWorld(textures = {}, shaders = {}) {
  const group = new THREE.Group();
  group.name = 'AoT_SkyIsland_World';

  const waterMeshes = [];
  const waterfallMeshes = [];
  const districts = getDistrictDefs();
  const rng = createRng(1042009);

  // Prep textures safely
  const wallMap = prepTex(textures.wallMap, true);
  const wallBump = prepTex(textures.wallBump, false);
  const wallNormal = prepTex(textures.wallNormal, false);
  const wallRough = prepTex(textures.wallRough, false);
  const roofMap = prepTex(textures.roofMap, true);
  const roofBump = prepTex(textures.roofBump, false);
  const roofNormal = prepTex(textures.roofNormal, false);
  const facadeMap = prepTex(textures.facadeMap, true);
  const terrainMap = prepTex(textures.terrainMap, true);
  const terrainBump = prepTex(textures.terrainBump, false);
  const terrainNormal = prepTex(textures.terrainNormal, false);
  const cobbleMap = prepTex(textures.cobbleMap, true);
  const cobbleBump = prepTex(textures.cobbleBump, false);
  const cobbleNormal = prepTex(textures.cobbleNormal, false);
  const cliffMap = prepTex(textures.cliffMap, true);
  const cliffBump = prepTex(textures.cliffBump, false);
  const cliffNormal = prepTex(textures.cliffNormal, false);
  const woodMap = prepTex(textures.woodMap, true);
  const woodNormal = prepTex(textures.woodNormal, false);

  const windUniforms = { uWindTime: { value: 0 } };

  // Shared core materials (low draw calls, true tangent-space normal maps!)
  const wallMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xf4eee0,
    map: wallMap,
    roughnessMap: wallRough,
    roughness: 0.88,
    metalness: 0.02,
    vertexColors: true,
  }, wallNormal, wallBump, 1.05, 1.05, 0.28));

  const towerMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xeee5d5,
    map: wallMap,
    roughness: 0.88,
    metalness: 0.02,
  }, wallNormal, wallBump, 1.0, 1.0, 0.26));

  const merlonMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xeae1cf,
    map: wallMap,
    roughness: 0.9,
    metalness: 0.02,
  }, wallNormal, wallBump, 0.85, 0.85, 0.16));

  const slateMat = new THREE.MeshStandardMaterial({
    color: 0x526273,
    roughness: 0.66,
    metalness: 0.12,
  });

  const woodMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xa17954,
    map: woodMap,
    roughness: 0.84,
    metalness: 0.04,
  }, woodNormal, null, 0.92, 0.92, 0.2));

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x3b4149,
    roughness: 0.48,
    metalness: 0.68,
  });

  const cobbleMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xd9cfc0,
    map: cobbleMap,
    roughness: 0.90,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }, cobbleNormal, cobbleBump, 0.95, 0.95, 0.14));

  const roadMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xcab999,
    map: cobbleMap,
    roughness: 0.94,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }, cobbleNormal, cobbleBump, 0.62, 0.62, 0.08));

  const terrainMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xe2e8d4,
    map: terrainMap,
    roughness: 0.94,
    metalness: 0.0,
    vertexColors: true,
  }, terrainNormal, terrainBump, 0.82, 0.82, 0.22));

  const cliffMat = applyTriplanarCliffShader(new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xffffff,
    map: cliffMap,
    roughness: 0.94,
    metalness: 0.02,
    vertexColors: true,
  }, cliffNormal, cliffBump, 1.05, 1.05, 0.55)));

  const isletGrassMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0x7b985c,
    map: terrainMap,
    roughness: 0.94,
    metalness: 0.0,
  }, terrainNormal, terrainBump, 0.72, 0.72, 0.16));

  const isletFoliageMat = applyWindSwayShader(new THREE.MeshStandardMaterial({
    color: 0x2a4f2a,
    roughness: 0.88,
    metalness: 0.0,
    flatShading: true,
  }), windUniforms, 0.65);

  const rimRockMat = applyTriplanarCliffShader(new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xf4eee6,
    map: cliffMap,
    roughness: 0.94,
    metalness: 0.02,
  }, cliffNormal, cliffBump, 1.0, 1.0, 0.45)));

  const riverBankMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0x5c5540,
    roughness: 0.90,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }, terrainNormal, terrainBump, 0.65, 0.65, 0.14));

  const vineMat = new THREE.MeshStandardMaterial({
    color: 0x3b4e2f,
    roughness: 0.95,
  });

  const houseWallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: facadeMap,
    roughness: 0.86,
    metalness: 0.02,
  });

  const houseRoofMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xffffff,
    map: roofMap,
    roughness: 0.82,
    metalness: 0.03,
  }, roofNormal, roofBump, 1.08, 1.08, 0.24));

  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3626,
    roughness: 0.95,
  });

  const spruceFoliageMat = applyWindSwayShader(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.89,
    metalness: 0.0,
    vertexColors: true,
    flatShading: true,
  }), windUniforms, 1.0);

  const grassTuftMat = applyWindSwayShader(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    vertexColors: true,
    side: THREE.DoubleSide,
  }), windUniforms, 1.45);

  const rubbleMat = new THREE.MeshStandardMaterial(applyReliefMaps({
    color: 0xffffff,
    map: wallMap,
    roughness: 0.93,
    metalness: 0.02,
  }, wallNormal, wallBump, 0.95, 0.95, 0.35));

  // Water & Waterfall shaders (with clean standard fallbacks if shaders omitted)
  const waterMat = shaders && typeof shaders.createWaterMaterial === 'function'
    ? shaders.createWaterMaterial()
    : new THREE.MeshStandardMaterial({ color: 0x2b7fa3, roughness: 0.16, metalness: 0.25, transparent: true, opacity: 0.92 });

  const waterfallMat = shaders && typeof shaders.createWaterfallMaterial === 'function'
    ? shaders.createWaterfallMaterial()
    : new THREE.MeshBasicMaterial({ color: 0xcbeeff, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false });

  // ============================================================
  // 1. RIVER PATHS (computed early so roads/trees/houses avoid them)
  // ============================================================
  const southRim = getIslandRimRadius(Math.PI / 2);
  const eastRim = getIslandRimRadius(Math.atan2(14, 126));
  const westRim = getIslandRimRadius(Math.atan2(-14, -126));

  // Main river flowing from Sina North -> East of Mitras -> Ehrmich -> Trost -> Shiganshina -> South Waterfall
  const mainRiverUpperPts = [
    { x: -1.8, z: -125.0 },
    { x: -3.5, z: -108.5 },
    { x: -2.0, z: -86.0 },
    { x: 4.5, z: -64.0 },
    { x: 10.5, z: -42.0 },
    { x: 15.5, z: -20.0 },
    { x: 16.2, z: 0.0 },
    { x: 14.5, z: 22.0 },
    { x: 9.2, z: 42.0 },
    { x: 5.0, z: 56.0 },
    { x: 5.4, z: 68.0 },
    { x: 5.2, z: 82.0 },
    { x: 5.2, z: 96.0 },
  ];

  // Hero Shiganshina canal + outer exit to South cliff waterfall (clears breach & Titan cleanly!)
  const shigCanalPts = [
    { x: 5.2, z: 95.2 },
    { x: 5.2, z: 100.5 },
    { x: 5.2, z: 105.0 },
    { x: 5.8, z: 108.6 },
    { x: 7.4, z: 111.8 },
    { x: 9.8, z: 116.5 },
    { x: 11.4, z: 122.0 },
    { x: 11.8, z: southRim + 0.35 },
  ];

  // East tributary river -> East cliff waterfall
  const eastRiverPts = [
    { x: 16.0, z: 3.0 },
    { x: 29.0, z: 10.5 },
    { x: 44.0, z: 13.5 },
    { x: 64.0, z: 14.5 },
    { x: 86.0, z: 13.8 },
    { x: 104.0, z: 14.8 },
    { x: eastRim + 0.35, z: 14.2 },
  ];

  // West tributary river -> West cliff waterfall
  const westRiverPts = [
    { x: -13.0, z: -2.0 },
    { x: -28.0, z: -9.5 },
    { x: -45.0, z: -13.8 },
    { x: -64.0, z: -14.8 },
    { x: -85.0, z: -14.0 },
    { x: -104.0, z: -14.8 },
    { x: -westRim - 0.35, z: -14.0 },
  ];

  const allRiverPaths = [
    { pts: mainRiverUpperPts, w: 2.35 },
    { pts: shigCanalPts, w: 2.05 },
    { pts: eastRiverPts, w: 2.15 },
    { pts: westRiverPts, w: 2.05 },
  ];

  // Distance to river exit notches (to flatten terrain hills right where water spills off cliff)
  const riverExitNotches = [
    { x: 11.8, z: southRim },
    { x: eastRim, z: 14.2 },
    { x: -westRim, z: -14.0 },
    { x: -1.8, z: -getIslandRimRadius(-Math.PI / 2) },
  ];

  function getFlatGroundY(x, z) {
    let y = getTerrainHeight(x, z);
    for (let i = 0; i < riverExitNotches.length; i++) {
      const n = riverExitNotches[i];
      const d = Math.hypot(x - n.x, z - n.z);
      if (d < 12.0) {
        y *= smoothstep(5.5, 12.0, d);
      }
    }
    return y;
  }

  // ============================================================
  // 2. FLOATING SKY ISLAND BODY (WATERTIGHT TOP + CRAGGY UNDERSIDE)
  // ============================================================
  const ANG_SEGS = 160;
  const RAD_RINGS = 26;
  const rimRadii = new Float32Array(ANG_SEGS);
  const rimY = new Float32Array(ANG_SEGS);

  for (let i = 0; i < ANG_SEGS; i++) {
    const a = (i / ANG_SEGS) * Math.PI * 2;
    const r = getIslandRimRadius(a);
    rimRadii[i] = r;
    rimY[i] = getFlatGroundY(Math.cos(a) * r, Math.sin(a) * r);
  }

  // Top terrain disk
  const topPos = [0, 0, 0];
  const topUv = [0, 0];
  const topCol = [0.95, 0.96, 0.90];
  const topIdx = [];

  for (let r = 1; r <= RAD_RINGS; r++) {
    const rf = r / RAD_RINGS;
    for (let i = 0; i < ANG_SEGS; i++) {
      const a = (i / ANG_SEGS) * Math.PI * 2;
      const rr = rimRadii[i] * rf;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const y = r === RAD_RINGS ? rimY[i] : getFlatGroundY(x, z);
      topPos.push(x, y, z);
      topUv.push(x * 0.022, z * 0.022);

      // Rich biome color grading across the canon rings!
      const nBiome = fbm2D(x * 0.032, z * 0.032, 3, 701);
      let cr = 0.88 + nBiome * 0.14;
      let cg = 0.94 + nBiome * 0.12;
      let cb = 0.78 + nBiome * 0.10;

      if (rr < CONFIG.R_SINA) {
        // Inside Wall Sina: lush manicured royal green meadows
        cr *= 0.95; cg *= 1.03; cb *= 0.94;
      } else if (rr < CONFIG.R_ROSE) {
        // Rose<->Sina (130km belt): sunlit agricultural warmth + olive tones
        cr *= 1.03; cg *= 0.99; cb *= 0.88;
      } else if (rr < CONFIG.R_MARIA) {
        // Maria<->Rose (100km belt): rugged frontier plains
        cr *= 0.94; cg *= 0.95; cb *= 0.84;
      } else if (rr > CONFIG.R_MARIA + 12) {
        // Outer cliff rim: rocky taupe-sage edge blend
        const edge = smoothstep(CONFIG.R_MARIA + 12, rimRadii[i], rr);
        cr = THREE.MathUtils.lerp(cr, 0.78, edge * 0.65);
        cg = THREE.MathUtils.lerp(cg, 0.74, edge * 0.65);
        cb = THREE.MathUtils.lerp(cb, 0.63, edge * 0.65);
      }
      topCol.push(cr, cg, cb);
    }
  }
  for (let i = 0; i < ANG_SEGS; i++) {
    const i1 = (i + 1) % ANG_SEGS;
    // CCW around +Y when looking down (z = sin, x = cos -> right-handed +Y normal!)
    topIdx.push(0, 1 + i1, 1 + i);
  }
  for (let r = 1; r < RAD_RINGS; r++) {
    const row0 = 1 + (r - 1) * ANG_SEGS;
    const row1 = 1 + r * ANG_SEGS;
    for (let i = 0; i < ANG_SEGS; i++) {
      const i1 = (i + 1) % ANG_SEGS;
      topIdx.push(row0 + i, row0 + i1, row1 + i);
      topIdx.push(row0 + i1, row1 + i1, row1 + i);
    }
  }
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
  terrainGeo.setAttribute('uv', new THREE.Float32BufferAttribute(topUv, 2));
  terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(topCol, 3));
  terrainGeo.setIndex(topIdx);
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.name = 'SkyIsland_TopTerrain';
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  group.add(terrainMesh);

  // Subtle patchwork farmland rectangles (Maria<->Rose & Rose<->Sina gaps!)
  const patchGeo = new THREE.PlaneGeometry(1, 1);
  patchGeo.rotateX(-Math.PI / 2);
  const patchItems = [];
  const patchPalette = [0xbca85d, 0xa39c50, 0x8a9d56, 0xcab06a, 0x7d924d, 0xb29958];
  for (let i = 0; i < 190; i++) {
    const a = rng() * Math.PI * 2;
    const inInnerBelt = rng() < 0.45;
    const r = inInnerBelt
      ? CONFIG.R_SINA + 11 + rng() * (CONFIG.R_ROSE - CONFIG.R_SINA - 22)
      : CONFIG.R_ROSE + 11 + rng() * (CONFIG.R_MARIA - CONFIG.R_ROSE - 21);
    const px = Math.cos(a) * r;
    const pz = Math.sin(a) * r;
    if (Math.abs(px) < 6.5 || Math.abs(pz) < 6.5) continue;
    let skip = false;
    for (const d of districts) {
      if (isInsideDistrict(px, pz, d, 5.2)) { skip = true; break; }
    }
    if (skip) continue;
    let minRiv = Infinity;
    for (const rv of allRiverPaths) minRiv = Math.min(minRiv, distToPolyline(px, pz, rv.pts));
    if (minRiv < 6.0) continue;
    const w = 4.2 + rng() * 6.5;
    const h = 3.0 + rng() * 5.2;
    const col = patchPalette[Math.floor(rng() * patchPalette.length)];
    pushInst(patchItems, px, 0.025, pz, 0, a + Math.PI * 0.5 + (rng() - 0.5) * 0.35, 0, w, 1, h, col);
  }
  const patchMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: terrainMap,
    roughness: 0.96,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    transparent: true,
    opacity: 0.72,
  });
  const farmlandMesh = createInstancedMesh(patchGeo, patchMat, patchItems, false, true);
  if (farmlandMesh) {
    farmlandMesh.name = 'Farmland_Patchwork';
    group.add(farmlandMesh);
  }

  // Watertight inverted craggy floating cliff underside (shares exact rim ring!)
  const V_RINGS = 26;
  const CLIFF_MAX_DEPTH = 59.0;
  const cliffPos = [];
  const cliffUv = [];
  const cliffCol = [];
  const cliffIdx = [];

  for (let v = 0; v <= V_RINGS; v++) {
    const vf = v / V_RINGS;
    // Dramatic sheer upper cliff (0..0.12) then craggy terraced floating mountain taper
    let radialScale;
    if (vf < 0.11) {
      radialScale = 1.0 - vf * 0.14 + Math.sin(vf * 28) * 0.018;
    } else {
      const vt = (vf - 0.11) / 0.89;
      radialScale = 0.985 * Math.pow(1 - vt, 0.74);
      // Bold terraced rock strata ledges & slight cantilever steps
      radialScale += (Math.sin(vt * Math.PI * 8.5) * 0.042 + Math.cos(vt * Math.PI * 17.0) * 0.014) * (1 - vt * 0.85);
    }

    for (let i = 0; i < ANG_SEGS; i++) {
      const a = (i / ANG_SEGS) * Math.PI * 2;
      const baseR = rimRadii[i];
      const topY = rimY[i];
      if (v === 0) {
        cliffPos.push(Math.cos(a) * baseR, topY, Math.sin(a) * baseR);
        cliffUv.push((i / ANG_SEGS) * 14.0, 0);
        cliffCol.push(0.62, 0.68, 0.48); // subtle mossy overhanging lip under grass
      } else if (v === V_RINGS) {
        cliffPos.push(2.4, -CLIFF_MAX_DEPTH - 5.2, -1.8);
        cliffUv.push((i / ANG_SEGS) * 14.0, 4.5);
        cliffCol.push(0.42, 0.40, 0.39);
      } else {
        const flute = fbm2D(Math.cos(a) * 4.2 + vf * 1.6, Math.sin(a) * 4.2 - vf * 1.3, 4, 911);
        const ridge = Math.abs(fbm2D(Math.cos(a) * 6.5, Math.sin(a) * 6.5, 3, 211) - 0.5) * 2.0;
        const strata = fbm2D(a * 1.9, vf * 8.5, 3, 443);
        const jag = 0.82 + flute * 0.28 + ridge * 0.14 + (strata - 0.5) * 0.16;
        const rr = baseR * radialScale * (v < 2 ? 0.985 + flute * 0.032 : jag);

        // Two asymmetric sub-spires around NW & SE for epic floating mountain silhouette
        const spire1 = Math.pow(Math.max(0, Math.cos(a - 0.9)), 6) * Math.sin(vf * Math.PI) * 12.0;
        const spire2 = Math.pow(Math.max(0, Math.cos(a + 2.3)), 6) * Math.sin(vf * Math.PI) * 9.5;
        const spire3 = Math.pow(Math.max(0, Math.cos(a - 2.6)), 8) * Math.sin(vf * Math.PI) * 7.0;
        const cragY = (flute - 0.5) * 9.0 * smoothstep(0.08, 0.35, vf) * (1 - vf * 0.28);
        const y = topY - CLIFF_MAX_DEPTH * Math.pow(vf, 1.06) - spire1 - spire2 - spire3 + cragY;

        cliffPos.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
        cliffUv.push((i / ANG_SEGS) * 14.0, vf * 4.2);

        // Subtle height AO + warm-to-cool mineral variation (no artificial stripe bands!)
        const ao = 0.62 + 0.38 * (1 - vf * 0.65);
        const cragShade = 0.88 + 0.22 * flute;
        const cr = ao * cragShade * 0.98;
        const cg = ao * cragShade * 0.96;
        const cb = ao * cragShade * 0.93;
        cliffCol.push(cr, cg, cb);
      }
    }
  }
  for (let v = 0; v < V_RINGS; v++) {
    for (let i = 0; i < ANG_SEGS; i++) {
      const i1 = (i + 1) % ANG_SEGS;
      const a = v * ANG_SEGS + i;
      const b = v * ANG_SEGS + i1;
      const c = (v + 1) * ANG_SEGS + i;
      const d = (v + 1) * ANG_SEGS + i1;
      // Verified outward/downward winding for right-handed (cos(a), y, sin(a))!
      cliffIdx.push(a, b, c, b, d, c);
    }
  }
  const cliffGeo = new THREE.BufferGeometry();
  cliffGeo.setAttribute('position', new THREE.Float32BufferAttribute(cliffPos, 3));
  cliffGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cliffUv, 2));
  cliffGeo.setAttribute('color', new THREE.Float32BufferAttribute(cliffCol, 3));
  cliffGeo.setIndex(cliffIdx);
  cliffGeo.computeVertexNormals();
  const cliffMesh = new THREE.Mesh(cliffGeo, cliffMat);
  cliffMesh.name = 'SkyIsland_CliffUnderside';
  cliffMesh.castShadow = true;
  cliffMesh.receiveShadow = true;
  group.add(cliffMesh);

  // Subtle rim earth collar (small instanced cliffside boulders along outer edge for rugged depth)
  const rimRockGeo = new THREE.DodecahedronGeometry(1.0, 1);
  const rimRockItems = [];
  for (let i = 0; i < 110; i++) {
    const a = (i / 110) * Math.PI * 2 + (rng() - 0.5) * 0.04;
    const r = getIslandRimRadius(a) - 0.6 + (rng() - 0.5) * 1.8;
    const rx = Math.cos(a) * r;
    const rz = Math.sin(a) * r;
    // Skip right on Titan's back or waterfall lips
    if (Math.hypot(rx, rz - 115.6) < 6.0) continue;
    let skip = false;
    for (const n of riverExitNotches) if (Math.hypot(rx - n.x, rz - n.z) < 5.5) skip = true;
    if (skip) continue;
    const ry = getFlatGroundY(rx, rz) - 0.55;
    const sx = 1.6 + rng() * 2.4;
    const sy = 0.55 + rng() * 0.72;
    const sz = 1.5 + rng() * 2.2;
    pushInst(rimRockItems, rx, ry, rz, rng() * 0.3, rng() * Math.PI, rng() * 0.3, sx, sy, sz, 0xffffff);
  }
  const rimRocks = createInstancedMesh(rimRockGeo, rimRockMat, rimRockItems, true, true);
  if (rimRocks) {
    rimRocks.name = 'Rim_Boulders';
    group.add(rimRocks);
  }

  // 4 Floating Satellite Rock Islets + tiny drifting debris shards
  const isletDefs = [
    { x: -138, y: -6, z: 62, r: 12.0, d: 20, seed: 201 },
    { x: 132, y: -11, z: 76, r: 9.8, d: 17, seed: 307 },
    { x: 122, y: -4, z: -98, r: 13.5, d: 23, seed: 419 },
    { x: -120, y: -13, z: -92, r: 8.6, d: 15, seed: 521 },
  ];
  const isletGroup = new THREE.Group();
  isletGroup.name = 'Satellite_Islets';
  for (const def of isletDefs) {
    const islet = buildSatelliteIslet(def.r, def.d, def.seed, cliffMat, isletGrassMat, vineMat, trunkMat, isletFoliageMat);
    islet.position.set(def.x, def.y, def.z);
    isletGroup.add(islet);
  }
  // Tiny floating rock shards drifting below the island
  const shardGeo = new THREE.DodecahedronGeometry(1.0, 0);
  const shardItems = [
    { x: -62, y: -32, z: 108, s: 2.6 },
    { x: 52, y: -36, z: 98, s: 3.1 },
    { x: -86, y: -26, z: -32, s: 2.2 },
    { x: 90, y: -30, z: -48, s: 2.8 },
    { x: 18, y: -52, z: 54, s: 2.0 },
    { x: -24, y: -48, z: -60, s: 2.5 },
  ].map((s) => ({ x: s.x, y: s.y, z: s.z, rx: rng() * 2, ry: rng() * 2, rz: rng() * 2, sx: s.s, sy: s.s * 1.4, sz: s.s * 0.9, colorHex: 0xffffff }));
  const shardMesh = createInstancedMesh(shardGeo, rimRockMat, shardItems, false, true);
  if (shardMesh) isletGroup.add(shardMesh);
  group.add(isletGroup);

  // ============================================================
  // 3. SEGMENTED DESTRUCTIBLE CANON WALLS + UNIFIED REGISTRY
  // ============================================================
  const wallGroup = new THREE.Group();
  wallGroup.name = 'Canon_Walls';
  const merlonItems = [];
  const buttressItems = [];
  const merlonMeta = [];
  const buttressMeta = [];

  const H = CONFIG.WALL_HEIGHT;
  const T = CONFIG.WALL_THICKNESS;

  // Unified destructible registry + coarse spatial grid (fast O(1) cell queries!)
  const destructibles = [];
  const GRID_CELL = 12.0;
  const spatialGrid = new Map();
  const wallSegLookup = []; // for attaching merlons/buttresses/gatehouses to parent wall segments
  const _zeroMat = new THREE.Matrix4().makeTranslation(0, -999, 0).scale(new THREE.Vector3(0, 0, 0));
  const _tmpMat = new THREE.Matrix4();
  const _tmpDummy = new THREE.Object3D();
  const _dirtyInstMeshes = new Set();

  function gridKey(ix, iz) {
    return `${ix},${iz}`;
  }

  function registerDestructible(entry) {
    const id = destructibles.length;
    entry.id = id;
    entry.intact = true;
    entry.attachedIds = entry.attachedIds || [];
    entry.maxHp = entry.hp;
    destructibles.push(entry);

    const r = Math.max(0.5, entry.radius || 1.0);
    const minX = entry.boxMinX !== undefined ? entry.boxMinX : entry.x - r;
    const maxX = entry.boxMaxX !== undefined ? entry.boxMaxX : entry.x + r;
    const minZ = entry.boxMinZ !== undefined ? entry.boxMinZ : entry.z - r;
    const maxZ = entry.boxMaxZ !== undefined ? entry.boxMaxZ : entry.z + r;
    const ix0 = Math.floor(minX / GRID_CELL);
    const ix1 = Math.floor(maxX / GRID_CELL);
    const iz0 = Math.floor(minZ / GRID_CELL);
    const iz1 = Math.floor(maxZ / GRID_CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = gridKey(ix, iz);
        let list = spatialGrid.get(k);
        if (!list) { list = []; spatialGrid.set(k, list); }
        list.push(id);
      }
    }
    return entry;
  }

  function wrapAngleNear(a, ref) {
    let d = a - ref;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return ref + d;
  }

  function findParentWallSeg(cx, cz, radius, angle) {
    for (let i = 0; i < wallSegLookup.length; i++) {
      const seg = wallSegLookup[i];
      if (Math.abs(seg.segCx - cx) > 0.25 || Math.abs(seg.segCz - cz) > 0.25 || Math.abs(seg.segR - radius) > 0.25) continue;
      const mid = (seg.segAngle0 + seg.segAngle1) * 0.5;
      const wa = wrapAngleNear(angle, mid);
      if (wa >= seg.segAngle0 - 0.04 && wa <= seg.segAngle1 + 0.04) return seg;
    }
    return null;
  }

  function addSegmentedWallArc(cx, cz, radius, startAngle, endAngle, targetArcLen, namePrefix, segsPerPiece = 6) {
    const span = endAngle - startAngle;
    const totalArc = Math.abs(span) * radius;
    const pieceCount = Math.max(2, Math.round(totalArc / targetArcLen));
    const created = [];
    for (let i = 0; i < pieceCount; i++) {
      const a0 = startAngle + (i / pieceCount) * span;
      const a1 = startAngle + ((i + 1) / pieceCount) * span;
      const aLo = Math.min(a0, a1);
      const aHi = Math.max(a0, a1);
      const mid = (aLo + aHi) * 0.5;
      const segLen = Math.abs(a1 - a0) * radius;
      const mx = cx + Math.cos(mid) * radius;
      const mz = cz + Math.sin(mid) * radius;
      const geo = buildCurvedWallGeometry(cx, cz, radius, T, H, aLo, aHi, segsPerPiece, { capEnds: true });
      const mesh = new THREE.Mesh(geo, wallMat);
      mesh.name = `${namePrefix}_Seg_${i}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      wallGroup.add(mesh);

      const entry = registerDestructible({
        type: 'wall',
        x: mx, y: 0, z: mz,
        radius: Math.max(segLen * 0.55, T * 0.8),
        height: H,
        hp: 100,
        color: 0xd8cebc,
        isWallSeg: true,
        segCx: cx, segCz: cz, segR: radius,
        segAngle0: aLo, segAngle1: aHi,
        wallT: T,
        _hide: () => { mesh.visible = false; },
        _restore: () => { mesh.visible = true; },
        onDestroy: () => { mesh.visible = false; },
      });
      wallSegLookup.push(entry);
      created.push(entry);
    }
    return created;
  }

  const mainRings = [
    { name: 'Wall_Sina', R: CONFIG.R_SINA, buttressCount: 40, merlonStep: 3.4, targetArc: 9.2 },
    { name: 'Wall_Rose', R: CONFIG.R_ROSE, buttressCount: 56, merlonStep: 3.6, targetArc: 9.2 },
    { name: 'Wall_Maria', R: CONFIG.R_MARIA, buttressCount: 72, merlonStep: 3.8, targetArc: 9.2 },
  ];

  const addMerlonsAlongArc = (cx, cz, radius, startAngle, endAngle, stepLen, skipFn = null) => {
    const arc = Math.abs(endAngle - startAngle) * radius;
    const count = Math.max(2, Math.floor(arc / stepLen));
    const halfT = T * 0.5;
    for (let i = 0; i <= count; i++) {
      const a = startAngle + (endAngle - startAngle) * (i / count);
      const wx = cx + Math.cos(a) * radius;
      const wz = cz + Math.sin(a) * radius;
      if (skipFn && skipFn(wx, wz, a)) continue;
      // Outer merlon
      const ox = cx + Math.cos(a) * (radius + halfT - 0.24);
      const oz = cz + Math.sin(a) * (radius + halfT - 0.24);
      merlonMeta.push({ x: ox, y: H + 0.42, z: oz, cx, cz, radius, angle: a, color: 0xede5d5 });
      pushInst(merlonItems, ox, H + 0.42, oz, 0, -a + Math.PI * 0.5, 0, 1.15, 0.85, 0.46, 0xede5d5);
      // Inner merlon
      const ix = cx + Math.cos(a) * (radius - halfT + 0.24);
      const iz = cz + Math.sin(a) * (radius - halfT + 0.24);
      merlonMeta.push({ x: ix, y: H + 0.36, z: iz, cx, cz, radius, angle: a, color: 0xe5dccb });
      pushInst(merlonItems, ix, H + 0.36, iz, 0, -a + Math.PI * 0.5, 0, 1.05, 0.72, 0.40, 0xe5dccb);
    }
  };

  for (const ring of mainRings) {
    addSegmentedWallArc(0, 0, ring.R, 0, Math.PI * 2, ring.targetArc, ring.name, 5);

    // Exterior buttresses (skip right inside district centers)
    for (let i = 0; i < ring.buttressCount; i++) {
      const a = (i / ring.buttressCount) * Math.PI * 2;
      const px = Math.cos(a) * (ring.R + T * 0.5 + 0.42);
      const pz = Math.sin(a) * (ring.R + T * 0.5 + 0.42);
      let inside = false;
      for (const d of districts) {
        if (d.parentR === ring.R && isInsideDistrict(px, pz, d, 0.8)) {
          inside = true; break;
        }
      }
      if (inside) continue;
      buttressMeta.push({ x: px, y: 0, z: pz, cx: 0, cz: 0, radius: ring.R, angle: a, color: 0xddd3c1 });
      pushInst(buttressItems, px, H * 0.48, pz, 0, -a, 0, 0.92, H * 0.96, 1.15, 0xddd3c1);
    }

    // Battlements / crenellations
    addMerlonsAlongArc(0, 0, ring.R, 0, Math.PI * 2 - 0.01, ring.merlonStep, (wx, wz) => {
      for (const d of districts) {
        if (d.parentR === ring.R && Math.hypot(wx - d.cx, wz - d.cz) < 4.5) return true;
      }
      return false;
    });
  }

  // ============================================================
  // 4. ALL 12 DISTRICTS + HERO SHIGANSHINA BREACH + MITRAS
  // ============================================================
  const districtCenters = {};
  const houseWallItems = [];
  const houseRoofItems = [];
  const rubbleItems = [];

  const wallPalette = [0xffffff, 0xfff7ea, 0xf6eedf, 0xfff5e8, 0xf0e9dc, 0xfcf4e6];
  const roofPalette = [0xfff4eb, 0xf6dfd2, 0xffe9d8, 0xecd1c2, 0xfae6d9, 0xe6c7b4, 0x83929e];

  const towerBoxGeo = new THREE.BoxGeometry(2.2, 13.0, 2.2);
  const towerCapGeo = new THREE.ConeGeometry(2.05, 3.0, 4);
  towerCapGeo.rotateY(Math.PI / 4);
  const gateDoorGeo = new THREE.BoxGeometry(2.8, 4.1, 0.55);
  const bastionGeo = new THREE.BoxGeometry(5.6, 11.4, 3.6);
  const bastionItems = [];
  const bastionMeta = [];
  const towerItems = [];
  const towerMeta = [];
  const towerCapItems = [];
  const gateDoorItems = [];
  const gateDoorMeta = [];
  const houseMeta = [];
  const treeMeta = [];
  const rubbleMeta = [];
  const fieldRockMeta = [];

  for (const d of districts) {
    districtCenters[d.id] = new THREE.Vector3(d.cx, 0, d.cz);
    const dirX = Math.cos(d.dirAngle);
    const dirZ = Math.sin(d.dirAngle);
    const tanX = -dirZ;
    const tanZ = dirX;

    // Cobblestone ground disc inside district (y = 0.03)
    const floorGeo = new THREE.CircleGeometry(d.radius - T * 0.42, 42, d.dirAngle - Math.PI * 0.5, Math.PI);
    floorGeo.rotateX(-Math.PI / 2);
    // Align CircleGeometry (x, -z) correctly with world (x, z)
    floorGeo.dispose();
    const semiGeo = new THREE.BufferGeometry();
    const sp = [d.cx, 0.03, d.cz];
    const su = [d.cx * 0.2, d.cz * 0.2];
    const si = [];
    const semiSegs = 40;
    const innerR = d.radius - T * 0.32;
    for (let i = 0; i <= semiSegs; i++) {
      const ang = d.dirAngle - Math.PI * 0.5 + (i / semiSegs) * Math.PI;
      const sx = d.cx + Math.cos(ang) * innerR;
      const sz = d.cz + Math.sin(ang) * innerR;
      sp.push(sx, 0.03, sz);
      su.push(sx * 0.2, sz * 0.2);
    }
    for (let i = 0; i < semiSegs; i++) {
      si.push(0, 2 + i, 1 + i);
    }
    semiGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    semiGeo.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2));
    semiGeo.setIndex(si);
    semiGeo.computeVertexNormals();
    const floorMesh = new THREE.Mesh(semiGeo, cobbleMat);
    floorMesh.name = `Floor_${d.id}`;
    floorMesh.receiveShadow = true;
    group.add(floorMesh);

    // Inner Gate twin flanking watchtowers (on parent circular wall!)
    for (const side of [-1, 1]) {
      const tx = d.cx + tanX * side * (d.breached ? 2.85 : 2.8);
      const tz = d.cz + tanZ * side * (d.breached ? 2.85 : 2.8);
      towerMeta.push({ x: tx, z: tz, height: d.breached ? 16.0 : 15.0, radius: 1.5 });
      pushInst(towerItems, tx, 6.2, tz, 0, -d.dirAngle, 0, d.breached ? 1.0 : 0.88, d.breached ? 1.05 : 0.92, d.breached ? 1.0 : 0.88, 0xf4ece0);
      pushInst(towerCapItems, tx, (d.breached ? 14.3 : 13.4), tz, 0, -d.dirAngle, 0, d.breached ? 1.0 : 0.88, d.breached ? 1.05 : 0.92, d.breached ? 1.0 : 0.88, 0xf0f4f8);
    }
    // Closed Inner Gate timber door
    const igx = d.cx + dirX * (T * 0.5 + 0.05);
    const igz = d.cz + dirZ * (T * 0.5 + 0.05);
    gateDoorMeta.push({ x: igx, z: igz, cx: 0, cz: 0, radius: d.parentR, angle: Math.atan2(d.cz, d.cx), color: 0x8a5f3e });
    pushInst(gateDoorItems, igx, 2.05, igz, 0, -d.dirAngle + Math.PI * 0.5, 0, 1.0, 1.0, 1.0, 0xdbc6ae);

    // Outer District Semicircular Wall
    const startA = d.dirAngle - Math.PI * 0.5;
    const endA = d.dirAngle + Math.PI * 0.5;

    if (d.breached) {
      // HERO SHIGANSHINA: flanking breach piers fill ±[2.20..4.10]; curved outer arcs begin at ±4.05 so smashing piers opens an 8.1-wide walk-through breach!
      const breachGapAngle = Math.asin(CONFIG.BREACH_HALF_W / d.radius);
      const arcStartGapAngle = Math.asin(4.02 / d.radius);
      addSegmentedWallArc(d.cx, d.cz, d.radius, d.dirAngle + arcStartGapAngle, endA, 9.0, 'Shiganshina_Wall_West', 6);
      addSegmentedWallArc(d.cx, d.cz, d.radius, startA, d.dirAngle - arcStartGapAngle, 9.0, 'Shiganshina_Wall_East', 6);

      // Exterior buttresses around Shiganshina wall
      for (let i = 1; i < 11; i++) {
        const a = startA + (i / 11) * Math.PI;
        if (Math.abs(a - d.dirAngle) < breachGapAngle + 0.14) continue;
        const bx = d.cx + Math.cos(a) * (d.radius + T * 0.5 + 0.42);
        const bz = d.cz + Math.sin(a) * (d.radius + T * 0.5 + 0.42);
        buttressMeta.push({ x: bx, y: 0, z: bz, cx: d.cx, cz: d.cz, radius: d.radius, angle: a, color: 0xddd3c1 });
        pushInst(buttressItems, bx, H * 0.48, bz, 0, -a, 0, 0.92, H * 0.96, 1.15, 0xddd3c1);
      }

      // Skip merlons right where Colossal Titan hands grip (±2.7, 10.0, 112.5)!
      addMerlonsAlongArc(d.cx, d.cz, d.radius, startA, d.dirAngle - breachGapAngle - 0.11, 2.8);
      addMerlonsAlongArc(d.cx, d.cz, d.radius, d.dirAngle + breachGapAngle + 0.11, endA, 2.8);

      // SOLID JAGGED BROKEN STONE PIERS flanking breach gap x = ±2.2 (destructible so Titan can widen gate!)
      const pierEntries = [];
      for (const side of [-1, 1]) {
        const px = side * (CONFIG.BREACH_HALF_W + 0.95);
        const pierGeo = new THREE.BoxGeometry(1.9, H + 0.4, 2.75);
        const pier = new THREE.Mesh(pierGeo, towerMat);
        pier.position.set(px, (H - 0.4) * 0.5, CONFIG.OUTER_GATE_Z);
        pier.castShadow = true;
        pier.receiveShadow = true;
        pier.name = side < 0 ? 'Breach_Pier_West' : 'Breach_Pier_East';
        wallGroup.add(pier);

        const pierEntry = registerDestructible({
          type: 'wall',
          x: px, y: 0, z: CONFIG.OUTER_GATE_Z,
          radius: 1.85,
          height: H,
          hp: 65,
          color: 0xd8cebc,
          isWallSeg: true,
          boxMinX: px - 0.95, boxMaxX: px + 0.95,
          boxMinZ: CONFIG.OUTER_GATE_Z - 1.38, boxMaxZ: CONFIG.OUTER_GATE_Z + 1.38,
          _hide: () => { pier.visible = false; },
          _restore: () => { pier.visible = true; },
          onDestroy: () => { pier.visible = false; },
        });
        pierEntries.push(pierEntry);

        // Stepped jagged stone blocks along inner vertical cut edge (keeping x ∈ [-2.05, +2.05] cleanly open!)
        const jagHeights = [1.4, 3.0, 4.7, 6.5, 8.2];
        for (let j = 0; j < jagHeights.length; j++) {
          const jx = side * (CONFIG.BREACH_HALF_W + 0.10 + (j % 2) * 0.16);
          const jy = jagHeights[j];
          const jz = CONFIG.OUTER_GATE_Z + ((j % 3) - 1) * 0.55;
          rubbleMeta.push({ x: jx, y: jy, z: jz, size: 0.7, color: 0xd8cebc, pierIdx: side < 0 ? 0 : 1 });
          pushInst(rubbleItems, jx, jy, jz, (rng() - 0.5) * 0.25, (rng() - 0.5) * 0.4, (rng() - 0.5) * 0.2, 0.55, 0.85 + rng() * 0.5, 0.95 + rng() * 0.5, 0xd8cebc);
        }
        // Crumbled upper gatehouse lintel stubs (leaving breach center 100% open!)
        rubbleMeta.push({ x: side * (CONFIG.BREACH_HALF_W + 0.55), y: H + 0.35, z: CONFIG.OUTER_GATE_Z - 0.35, size: 0.8, color: 0xe4dbc9, pierIdx: side < 0 ? 0 : 1 });
        pushInst(rubbleItems, side * (CONFIG.BREACH_HALF_W + 0.55), H + 0.35, CONFIG.OUTER_GATE_Z - 0.35, 0.12, 0.2 * side, -0.18 * side, 0.95, 0.65, 1.3, 0xe4dbc9);
      }

      // Shattered Dark Wood Fortress Gate Doors blown inward (-Z) onto boulevard!
      const doorHalfGeo = new THREE.BoxGeometry(2.15, 4.6, 0.48);
      const strapGeo = new THREE.BoxGeometry(2.2, 0.24, 0.54);
      const mkBrokenDoor = (px, py, pz, rx, ry, rz) => {
        const dg = new THREE.Group();
        const wood = new THREE.Mesh(doorHalfGeo, woodMat);
        wood.castShadow = true; wood.receiveShadow = true;
        dg.add(wood);
        for (const sy of [-1.4, 0.0, 1.4]) {
          const strap = new THREE.Mesh(strapGeo, ironMat);
          strap.position.y = sy;
          dg.add(strap);
        }
        dg.position.set(px, py, pz);
        dg.rotation.set(rx, ry, rz);
        wallGroup.add(dg);
        registerDestructible({
          type: 'gate',
          x: px, y: 0, z: pz,
          radius: 1.6, height: 2.2, hp: 30, color: 0x8a5f3e, isWallSeg: false,
          _hide: () => { dg.visible = false; },
          _restore: () => { dg.visible = true; },
          onDestroy: () => { dg.visible = false; },
        });
        return dg;
      };
      mkBrokenDoor(-1.25, 1.05, 108.9, -1.24, 0.32, 0.22);
      mkBrokenDoor(1.35, 1.08, 108.2, -1.16, -0.45, -0.18);

      // Limestone Rubble & Dust Debris Field spilling inward down Shiganshina main boulevard
      for (let i = 0; i < 135; i++) {
        const u = Math.pow(rng(), 0.72); // denser closer to gate!
        const rz = CONFIG.OUTER_GATE_Z - 0.6 - u * 8.4;
        const spread = 1.9 + u * 2.1;
        const rx = (rng() - 0.5) * 2.0 * spread;
        const sBase = (0.28 + rng() * 0.78) * (1.15 - u * 0.58);
        const shade = rng() < 0.3 ? 0xc2b7a5 : (rng() < 0.6 ? 0xd9cfc0 : 0xa69b8a);
        rubbleMeta.push({ x: rx, y: sBase * 0.34, z: rz, size: sBase, color: shade, pierIdx: -1 });
        pushInst(
          rubbleItems, rx, sBase * 0.34, rz,
          rng() * Math.PI, rng() * Math.PI, rng() * Math.PI,
          sBase * (0.9 + rng() * 0.7), sBase * (0.55 + rng() * 0.65), sBase * (0.8 + rng() * 0.7),
          shade
        );
      }
      // Also small scatter outside right in front of the breach edges (clearing Titan feet at z=115.6)
      for (let i = 0; i < 24; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const rx = side * (1.8 + rng() * 2.4);
        const rz = CONFIG.OUTER_GATE_Z + 1.45 + rng() * 1.4;
        const s = 0.25 + rng() * 0.45;
        rubbleMeta.push({ x: rx, y: s * 0.28, z: rz, size: s, color: 0xcabfaf, pierIdx: -1 });
        pushInst(rubbleItems, rx, s * 0.28, rz, rng() * 2, rng() * 2, rng() * 2, s * 1.2, s * 0.6, s, 0xcabfaf);
      }
      // Low sculpted rubble dust mounds right behind breach threshold
      const moundGeo = new THREE.SphereGeometry(1, 10, 7);
      const moundMat = new THREE.MeshStandardMaterial({ color: 0xbcae98, roughness: 0.98, map: wallMap });
      for (const m of [
        { x: -1.4, z: 110.2, sx: 2.2, sy: 0.55, sz: 2.4 },
        { x: 1.5, z: 110.0, sx: 2.3, sy: 0.62, sz: 2.1 },
        { x: 0.0, z: 108.6, sx: 1.8, sy: 0.36, sz: 2.5 },
      ]) {
        const mm = new THREE.Mesh(moundGeo, moundMat);
        mm.position.set(m.x, 0.02, m.z);
        mm.scale.set(m.sx, m.sy, m.sz);
        mm.receiveShadow = true;
        mm.castShadow = true;
        wallGroup.add(mm);
      }

      // Open stone water-gate arch with thin iron portcullis grate bars (blue canal flows beneath!)
      const addWaterPortcullis = (px, pz, rotY, frameW, depth) => {
        const pg = new THREE.Group();
        pg.position.set(px, 0, pz);
        pg.rotation.y = rotY;
        const archOpenW = frameW - 1.1;
        // Left & right limestone masonry piers
        for (const side of [-1, 1]) {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.58, 2.75, depth), towerMat);
          pier.position.set(side * (archOpenW * 0.5 + 0.29), 1.35, 0);
          pier.castShadow = true; pier.receiveShadow = true;
          pg.add(pier);
        }
        // Upper limestone lintel arch beam
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(frameW + 0.25, 0.72, depth + 0.14), merlonMat);
        lintel.position.set(0, 2.48, 0);
        lintel.castShadow = true; lintel.receiveShadow = true;
        pg.add(lintel);
        // Subtle recessed dark ceiling soffit inside tunnel (above water!)
        const soffit = new THREE.Mesh(new THREE.BoxGeometry(archOpenW, 0.22, depth - 0.1), ironMat);
        soffit.position.set(0, 2.02, 0);
        pg.add(soffit);
        // Thin vertical iron portcullis grate bars + horizontal crossbars on BOTH faces
        const barGeo = new THREE.CylinderGeometry(0.055, 0.055, 1.85, 6);
        const crossGeo = new THREE.BoxGeometry(archOpenW, 0.09, 0.09);
        for (const zFace of [-depth * 0.44, depth * 0.44]) {
          for (let b = -3; b <= 3; b++) {
            const bar = new THREE.Mesh(barGeo, ironMat);
            bar.position.set(b * (archOpenW / 7.5), 1.18, zFace);
            pg.add(bar);
          }
          for (const cy of [0.85, 1.52]) {
            const cross = new THREE.Mesh(crossGeo, ironMat);
            cross.position.set(0, cy, zFace);
            pg.add(cross);
          }
        }
        wallGroup.add(pg);
      };
      const wgAngle = Math.atan2(111.4 - d.cz, 7.2 - d.cx);
      const wgx = d.cx + Math.cos(wgAngle) * d.radius;
      const wgz = d.cz + Math.sin(wgAngle) * d.radius;
      addWaterPortcullis(wgx, wgz, -wgAngle + Math.PI * 0.5, 3.45, 3.15);
      addWaterPortcullis(5.2, 96.0, 0, 3.3, 3.15);
    } else {
      // Segmented Destructible Intact District Outer Wall Arc
      addSegmentedWallArc(d.cx, d.cz, d.radius, startA, endA, 9.0, `Wall_${d.id}`, 6);

      addMerlonsAlongArc(d.cx, d.cz, d.radius, startA, endA, 3.2, (wx, wz) => {
        const tipX = d.cx + dirX * d.radius;
        const tipZ = d.cz + dirZ * d.radius;
        return Math.hypot(wx - tipX, wz - tipZ) < 2.9;
      });

      // Solid closed Outer Gatehouse Bastion at radial tip
      const ox = d.cx + dirX * (d.radius + 0.15);
      const oz = d.cz + dirZ * (d.radius + 0.15);
      bastionMeta.push({ x: ox, z: oz, cx: d.cx, cz: d.cz, radius: d.radius, angle: d.dirAngle, color: 0xe8dfd0 });
      pushInst(bastionItems, ox, 5.5, oz, 0, -d.dirAngle + Math.PI * 0.5, 0, 0.92, 1.0, 1.0, 0xf4ece0);
      gateDoorMeta.push({ x: ox + dirX * 1.65, z: oz + dirZ * 1.65, cx: d.cx, cz: d.cz, radius: d.radius, angle: d.dirAngle, color: 0x8a5f3e });
      pushInst(gateDoorItems, ox + dirX * 1.65, 2.05, oz + dirZ * 1.65, 0, -d.dirAngle + Math.PI * 0.5, 0, 1.0, 1.0, 1.0, 0xdbc6ae);

      // Exterior buttresses on intact district
      for (let i = 1; i < 6; i++) {
        const a = startA + (i / 6) * Math.PI;
        if (Math.abs(a - d.dirAngle) < 0.25) continue;
        const bx = d.cx + Math.cos(a) * (d.radius + T * 0.5 + 0.4);
        const bz = d.cz + Math.sin(a) * (d.radius + T * 0.5 + 0.4);
        buttressMeta.push({ x: bx, y: 0, z: bz, cx: d.cx, cz: d.cz, radius: d.radius, angle: a, color: 0xddd3c1 });
        pushInst(buttressItems, bx, H * 0.48, bz, 0, -a, 0, 0.85, H * 0.96, 1.05, 0xddd3c1);
      }
    }

    // ---- DISTRICT HOUSES (Instanced, strictly respecting streets/plaza/canal/walls!) ----
    const maxR = d.radius - T * 0.52 - 0.62;
    const isShig = d.breached;

    if (isShig) {
      // Main Shiganshina cobblestone boulevard + central plaza + cross street
      const blvdGeo = new THREE.PlaneGeometry(4.4, 15.8);
      blvdGeo.rotateX(-Math.PI / 2);
      const blvdMesh = new THREE.Mesh(blvdGeo, roadMat);
      blvdMesh.position.set(0, 0.042, 104.0);
      blvdMesh.receiveShadow = true;
      group.add(blvdMesh);

      const plazaGeo = new THREE.CircleGeometry(3.2, 32);
      plazaGeo.rotateX(-Math.PI / 2);
      const plazaMesh = new THREE.Mesh(plazaGeo, roadMat);
      plazaMesh.position.set(0, 0.046, 101.8);
      plazaMesh.receiveShadow = true;
      group.add(plazaMesh);

      // Hero Monument / Fountain Obelisk in Shiganshina Central Plaza
      const fountainGroup = new THREE.Group();
      fountainGroup.position.set(0, 0, 101.8);
      const basin = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.7, 0.48, 16), towerMat);
      basin.position.y = 0.24; basin.castShadow = true; basin.receiveShadow = true;
      const fWater = new THREE.Mesh(new THREE.CircleGeometry(1.32, 16).rotateX(-Math.PI / 2), waterMat);
      fWater.position.y = 0.44;
      waterMeshes.push(fWater);
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 1.0, 8), towerMat);
      ped.position.y = 0.85; ped.castShadow = true;
      const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 2.35, 4).rotateY(Math.PI / 4), merlonMat);
      obelisk.position.y = 2.45; obelisk.castShadow = true;
      fountainGroup.add(basin, fWater, ped, obelisk);
      group.add(fountainGroup);

      // Shiganshina Gothic Clocktower (West of plaza) & Church Spire (East of canal)
      const addBellTower = (tx, tz, baseW, hTower, hSpire, hasClock = false) => {
        const bg = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(baseW, hTower, baseW), towerMat);
        body.position.y = hTower * 0.5 - 0.1; body.castShadow = true; body.receiveShadow = true;
        const spire = new THREE.Mesh(new THREE.ConeGeometry(baseW * 0.72, hSpire, 4).rotateY(Math.PI / 4), slateMat);
        spire.position.y = hTower + hSpire * 0.5 - 0.12; spire.castShadow = true;
        bg.add(body, spire);
        if (hasClock) {
          const faceGeo = new THREE.CircleGeometry(baseW * 0.28, 16);
          const faceMat = new THREE.MeshStandardMaterial({ color: 0xf7e6be, emissive: 0x3b2c12, emissiveIntensity: 0.35, roughness: 0.5 });
          for (const [fx, fz, ry] of [[0, baseW * 0.51, 0], [0, -baseW * 0.51, Math.PI], [baseW * 0.51, 0, Math.PI / 2], [-baseW * 0.51, 0, -Math.PI / 2]]) {
            const dial = new THREE.Mesh(faceGeo, faceMat);
            dial.position.set(fx, hTower * 0.78, fz);
            dial.rotation.y = ry;
            bg.add(dial);
          }
        }
        bg.position.set(tx, 0, tz);
        group.add(bg);
        registerDestructible({
          type: 'tower',
          x: tx, y: 0, z: tz,
          radius: baseW * 0.72, height: hTower + hSpire, hp: 50, color: 0xddd3c1, isWallSeg: false,
          _hide: () => { bg.visible = false; },
          _restore: () => { bg.visible = true; },
          onDestroy: () => { bg.visible = false; },
        });
      };
      addBellTower(-7.2, 100.4, 2.0, 5.2, 3.0, true);
      addBellTower(9.6, 99.8, 1.75, 4.6, 3.2, false);

      // 2 Stone Arch Bridges crossing Shiganshina Blue Canal at x = +5.2
      const addCanalBridge = (bz) => {
        const br = new THREE.Group();
        const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.32, 1.9), towerMat);
        deck.position.set(5.2, 0.56, bz); deck.castShadow = true; deck.receiveShadow = true;
        br.add(deck);
        for (const pzOff of [-0.82, 0.82]) {
          const parapet = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.38, 0.22), merlonMat);
          parapet.position.set(5.2, 0.88, bz + pzOff); parapet.castShadow = true;
          br.add(parapet);
        }
        for (const sx of [3.75, 6.65]) {
          const abut = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.65, 2.0), towerMat);
          abut.position.set(sx, 0.25, bz); abut.castShadow = true; abut.receiveShadow = true;
          br.add(abut);
        }
        group.add(br);
      };
      addCanalBridge(101.8);
      addCanalBridge(106.6);

      // Stone canal embankment walls lining x = +5.2 inside Shiganshina
      const bankGeo = new THREE.BoxGeometry(0.32, 0.42, 11.4);
      for (const side of [-1, 1]) {
        const bm = new THREE.Mesh(bankGeo, merlonMat);
        bm.position.set(5.2 + side * 1.16, 0.16, 102.0);
        bm.castShadow = true; bm.receiveShadow = true;
        group.add(bm);
      }

      // Dense European medieval streets packed with Nördlingen-style gabled row-houses!
      for (let gx = -14.8; gx <= 14.8; gx += 1.02) {
        for (let gz = 97.6; gz <= 111.0; gz += 1.10) {
          const px = gx + (rng() - 0.5) * 0.22;
          const pz = gz + (rng() - 0.5) * 0.22;
          const rDist = Math.hypot(px - d.cx, pz - d.cz);
          if (rDist > maxR) continue;
          // Exclude main boulevard & central plaza
          if (Math.abs(px) < 2.65) continue;
          if (Math.hypot(px, pz - 101.8) < 3.65) continue;
          // Exclude cross lane around z=101.8
          if (Math.abs(pz - 101.8) < 0.85 && Math.abs(px) < 12.6) continue;
          // Exclude secondary narrow ring alley
          if (Math.abs(rDist - 11.4) < 0.35 && Math.abs(px) > 3.2) continue;
          // Exclude canal path x≈5.2 + curving exit SE
          if (distToPolyline(px, pz, shigCanalPts) < 1.82) continue;
          // Exclude landmarks (clocktower & church)
          if (Math.hypot(px + 7.2, pz - 100.4) < 1.85) continue;
          if (Math.hypot(px - 9.6, pz - 99.8) < 1.7) continue;
          // Exclude inner gate flanking towers
          if (Math.abs(pz - 96.0) < 2.25 && Math.abs(px) < 4.5) continue;
          if (rng() < 0.06) continue;

          const w = 0.68 + rng() * 0.34;
          const l = 0.82 + rng() * 0.46;
          const h = 0.82 + rng() * 0.88;
          const rotY = rng() < 0.5 ? 0 : Math.PI * 0.5;
          const wCol = wallPalette[Math.floor(rng() * wallPalette.length)];
          const rCol = rng() < 0.07 ? 0x5c6268 : roofPalette[Math.floor(rng() * 6)];
          houseMeta.push({ x: px, z: pz, radius: Math.max(w, l) * 0.55, height: h * 1.65, roofColor: rCol === 0x5c6268 ? 0x5c6268 : 0xc86442 });
          pushInst(houseWallItems, px, 0.0, pz, 0, rotY + (rng() - 0.5) * 0.09, 0, w, h, l, wCol);
          pushInst(houseRoofItems, px, 0.0, pz, 0, rotY + (rng() - 0.5) * 0.09, 0, w, h, l, rCol);
        }
      }
    } else {
      // Other 11 intact districts: central lane + landmark spire + dense medieval grid!
      const landmarkX = d.cx + dirX * (d.radius * 0.45) + tanX * (d.radius * 0.38);
      const landmarkZ = d.cz + dirZ * (d.radius * 0.45) + tanZ * (d.radius * 0.38);
      const lmH = 3.6 + (d.radius * 0.14);
      const lmGroup = new THREE.Group();
      const lmTower = new THREE.Mesh(new THREE.BoxGeometry(1.5, lmH, 1.5), towerMat);
      lmTower.position.set(landmarkX, lmH * 0.5 - 0.1, landmarkZ);
      lmTower.castShadow = true; lmTower.receiveShadow = true;
      const lmSpire = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.5, 4).rotateY(Math.PI / 4), slateMat);
      lmSpire.position.set(landmarkX, lmH + 1.15, landmarkZ);
      lmSpire.castShadow = true;
      lmGroup.add(lmTower, lmSpire);
      group.add(lmGroup);
      registerDestructible({
        type: 'tower',
        x: landmarkX, y: 0, z: landmarkZ,
        radius: 1.1, height: lmH + 2.4, hp: 45, color: 0xddd3c1, isWallSeg: false,
        _hide: () => { lmGroup.visible = false; },
        _restore: () => { lmGroup.visible = true; },
        onDestroy: () => { lmGroup.visible = false; },
      });

      const stepU = 1.04;
      const stepV = 1.12;
      for (let u = -d.radius + 1.4; u <= d.radius - 1.4; u += stepU) {
        for (let v = 1.95; v <= d.radius - 1.5; v += stepV) {
          const ju = u + (rng() - 0.5) * 0.22;
          const jv = v + (rng() - 0.5) * 0.22;
          if (Math.hypot(ju, jv) > maxR) continue;
          if (Math.abs(ju) < 1.35) continue; // keep central avenue crisp & readable
          const px = d.cx + dirX * jv + tanX * ju;
          const pz = d.cz + dirZ * jv + tanZ * ju;
          if (Math.hypot(px - landmarkX, pz - landmarkZ) < 1.5) continue;
          let nearRiv = false;
          for (const rv of allRiverPaths) {
            if (distToPolyline(px, pz, rv.pts) < 1.7) { nearRiv = true; break; }
          }
          if (nearRiv || rng() < 0.10) continue;

          const w = 0.65 + rng() * 0.34;
          const l = 0.78 + rng() * 0.45;
          const h = 0.72 + rng() * 0.85;
          const rotY = -d.dirAngle + (rng() < 0.5 ? 0 : Math.PI * 0.5) + (rng() - 0.5) * 0.09;
          const wCol = wallPalette[Math.floor(rng() * wallPalette.length)];
          const rCol = rng() < 0.08 ? 0x5d656d : roofPalette[Math.floor(rng() * 6)];
          houseMeta.push({ x: px, z: pz, radius: Math.max(w, l) * 0.55, height: h * 1.65, roofColor: rCol === 0x5d656d ? 0x5d656d : 0xc86442 });
          pushInst(houseWallItems, px, 0, pz, 0, rotY, 0, w, h, l, wCol);
          pushInst(houseRoofItems, px, 0, pz, 0, rotY, 0, w, h, l, rCol);
        }
      }
    }
  }

  // ---- MITRAS ROYAL CAPITAL (Center 0, 0, 0, R=12.5) ----
  const mitrasGroup = new THREE.Group();
  mitrasGroup.name = 'Mitras_RoyalCapital';
  const mitrasFloor = new THREE.Mesh(new THREE.CircleGeometry(CONFIG.MITRAS_R + 0.6, 48).rotateX(-Math.PI / 2), cobbleMat);
  mitrasFloor.position.y = 0.035; mitrasFloor.receiveShadow = true;
  mitrasGroup.add(mitrasFloor);

  // Ornamental low boulevard curb ring around Mitras
  const curbGeo = buildCurvedWallGeometry(0, 0, CONFIG.MITRAS_R + 0.55, 0.75, 1.35, 0, Math.PI * 2, 64, { flare: 0.12, flareH: 0.35 });
  const curbMesh = new THREE.Mesh(curbGeo, merlonMat);
  curbMesh.castShadow = true; curbMesh.receiveShadow = true;
  mitrasGroup.add(curbMesh);

  // Grand Domed Royal Palace Citadel (destructible as hero landmark!)
  const palaceGroup = new THREE.Group();
  palaceGroup.name = 'Mitras_Royal_Palace';
  const palBase = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.8, 7.2), wallMat);
  palBase.position.y = 1.3; palBase.castShadow = true; palBase.receiveShadow = true;
  const palDrum = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.75, 2.9, 20), merlonMat);
  palDrum.position.y = 3.9; palDrum.castShadow = true; palDrum.receiveShadow = true;
  const domeMat = new THREE.MeshStandardMaterial({ color: 0x3f5e73, roughness: 0.36, metalness: 0.42 });
  const palDome = new THREE.Mesh(new THREE.SphereGeometry(2.6, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), domeMat);
  palDome.position.y = 5.3; palDome.castShadow = true;
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9b355, roughness: 0.32, metalness: 0.72 });
  const palFinial = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.65, 8), goldMat);
  palFinial.position.y = 8.45; palFinial.castShadow = true;
  palaceGroup.add(palBase, palDrum, palDome, palFinial);

  // 4 Corner Palace Turrets
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const tur = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.85, 5.1, 12), merlonMat);
      tur.position.set(sx * 3.45, 2.45, sz * 3.45); tur.castShadow = true; tur.receiveShadow = true;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.95, 2.2, 12), domeMat);
      cap.position.set(sx * 3.45, 6.05, sz * 3.45); cap.castShadow = true;
      palaceGroup.add(tur, cap);
    }
  }
  mitrasGroup.add(palaceGroup);
  group.add(mitrasGroup);

  registerDestructible({
    type: 'palace',
    x: 0, y: 0, z: 0, radius: 4.5, height: 9.2, hp: 160, color: 0xeee5d5, isWallSeg: false,
    _hide: () => { palaceGroup.visible = false; },
    _restore: () => { palaceGroup.visible = true; },
    onDestroy: () => { palaceGroup.visible = false; },
  });

  // Noble ivory/terracotta town rings around Mitras Palace
  for (const rr of [6.0, 7.5, 9.1, 10.8]) {
    const count = Math.floor((Math.PI * 2 * rr) / 1.32);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.04;
      const px = Math.cos(a) * rr;
      const pz = Math.sin(a) * rr;
      // Leave clean N/S/E/W royal avenues into the palace
      if (Math.abs(px) < 1.55 || Math.abs(pz) < 1.55) continue;
      const w = 0.78 + rng() * 0.30;
      const l = 0.92 + rng() * 0.38;
      const h = 0.95 + rng() * 0.95;
      const rCol = rng() < 0.22 ? 0x7d96a8 : 0xf7ddd0;
      houseMeta.push({ x: px, z: pz, radius: Math.max(w, l) * 0.55, height: h * 1.65, roofColor: rCol === 0x7d96a8 ? 0x4b6374 : 0xc86442 });
      pushInst(houseWallItems, px, 0, pz, 0, -a + Math.PI * 0.5, 0, w, h, l, 0xffffff);
      pushInst(houseRoofItems, px, 0, pz, 0, -a + Math.PI * 0.5, 0, w, h, l, rCol);
    }
  }

  // Build batched InstancedMeshes for all walls, districts, houses & rubble!
  const merlonMesh = createInstancedMesh(new THREE.BoxGeometry(1, 1, 1), merlonMat, merlonItems, true, true);
  if (merlonMesh) { merlonMesh.name = 'Wall_Crenellations'; wallGroup.add(merlonMesh); }
  const buttressMesh = createInstancedMesh(new THREE.BoxGeometry(1, 1, 1), towerMat, buttressItems, true, true);
  if (buttressMesh) { buttressMesh.name = 'Wall_Buttresses'; wallGroup.add(buttressMesh); }
  const bastionMesh = createInstancedMesh(bastionGeo, towerMat, bastionItems, true, true);
  if (bastionMesh) { bastionMesh.name = 'Outer_Gatehouses'; wallGroup.add(bastionMesh); }
  const towerMesh = createInstancedMesh(towerBoxGeo, towerMat, towerItems, true, true);
  if (towerMesh) { towerMesh.name = 'Inner_GuardTowers'; wallGroup.add(towerMesh); }
  const towerCapMesh = createInstancedMesh(towerCapGeo, slateMat, towerCapItems, true, true);
  if (towerCapMesh) { towerCapMesh.name = 'GuardTower_SpireCaps'; wallGroup.add(towerCapMesh); }
  const gateDoorMesh = createInstancedMesh(gateDoorGeo, woodMat, gateDoorItems, true, true);
  if (gateDoorMesh) { gateDoorMesh.name = 'Fortress_GateDoors'; wallGroup.add(gateDoorMesh); }
  const rubbleMesh = createInstancedMesh(new THREE.DodecahedronGeometry(0.62, 0), rubbleMat, rubbleItems, true, true);
  if (rubbleMesh) { rubbleMesh.name = 'Breach_Rubble'; wallGroup.add(rubbleMesh); }

  group.add(wallGroup);

  const houseWallGeo = createHouseBodyGeometry();
  const houseRoofGeo = createHouseRoofGeometry();
  const housesMesh = createInstancedMesh(houseWallGeo, houseWallMat, houseWallItems, true, true);
  const roofsMesh = createInstancedMesh(houseRoofGeo, houseRoofMat, houseRoofItems, true, true);
  if (housesMesh) { housesMesh.name = 'Medieval_House_Walls'; group.add(housesMesh); }
  if (roofsMesh) { roofsMesh.name = 'Medieval_House_Roofs'; group.add(roofsMesh); }

  // Register all InstancedMesh items into unified destructible registry!
  function saveInstMatrix(item) {
    _tmpDummy.position.set(item.x, item.y, item.z);
    _tmpDummy.rotation.set(item.rx, item.ry, item.rz);
    _tmpDummy.scale.set(item.sx, item.sy, item.sz);
    _tmpDummy.updateMatrix();
    return _tmpDummy.matrix.clone();
  }

  function makeInstHideRestore(pairs) {
    return {
      _hide: () => {
        for (let i = 0; i < pairs.length; i++) {
          const p = pairs[i];
          if (!p.mesh) continue;
          p.mesh.setMatrixAt(p.idx, _zeroMat);
          _dirtyInstMeshes.add(p.mesh);
        }
      },
      _restore: () => {
        for (let i = 0; i < pairs.length; i++) {
          const p = pairs[i];
          if (!p.mesh) continue;
          p.mesh.setMatrixAt(p.idx, p.orig);
          _dirtyInstMeshes.add(p.mesh);
        }
      },
    };
  }

  if (merlonMesh) {
    for (let i = 0; i < merlonMeta.length; i++) {
      const m = merlonMeta[i];
      const hr = makeInstHideRestore([{ mesh: merlonMesh, idx: i, orig: saveInstMatrix(merlonItems[i]) }]);
      const entry = registerDestructible({
        type: 'merlon', x: m.x, y: H, z: m.z, radius: 0.7, height: 0.9, hp: 15, color: m.color, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
      const parent = findParentWallSeg(m.cx, m.cz, m.radius, m.angle);
      if (parent) parent.attachedIds.push(entry.id);
    }
  }
  if (buttressMesh) {
    for (let i = 0; i < buttressMeta.length; i++) {
      const m = buttressMeta[i];
      const hr = makeInstHideRestore([{ mesh: buttressMesh, idx: i, orig: saveInstMatrix(buttressItems[i]) }]);
      const entry = registerDestructible({
        type: 'buttress', x: m.x, y: 0, z: m.z, radius: 0.85, height: H, hp: 40, color: m.color, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
      const parent = findParentWallSeg(m.cx, m.cz, m.radius, m.angle);
      if (parent) parent.attachedIds.push(entry.id);
    }
  }
  if (bastionMesh) {
    for (let i = 0; i < bastionMeta.length; i++) {
      const m = bastionMeta[i];
      const hr = makeInstHideRestore([{ mesh: bastionMesh, idx: i, orig: saveInstMatrix(bastionItems[i]) }]);
      const entry = registerDestructible({
        type: 'tower', x: m.x, y: 0, z: m.z, radius: 2.6, height: 11.4, hp: 80, color: m.color, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
      const parent = findParentWallSeg(m.cx, m.cz, m.radius, m.angle);
      if (parent) parent.attachedIds.push(entry.id);
    }
  }
  if (towerMesh) {
    for (let i = 0; i < towerMeta.length; i++) {
      const m = towerMeta[i];
      const pairs = [{ mesh: towerMesh, idx: i, orig: saveInstMatrix(towerItems[i]) }];
      if (towerCapMesh) pairs.push({ mesh: towerCapMesh, idx: i, orig: saveInstMatrix(towerCapItems[i]) });
      const hr = makeInstHideRestore(pairs);
      registerDestructible({
        type: 'tower', x: m.x, y: 0, z: m.z, radius: m.radius, height: m.height, hp: 60, color: 0xe8dfd0, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
    }
  }
  if (gateDoorMesh) {
    for (let i = 0; i < gateDoorMeta.length; i++) {
      const m = gateDoorMeta[i];
      const hr = makeInstHideRestore([{ mesh: gateDoorMesh, idx: i, orig: saveInstMatrix(gateDoorItems[i]) }]);
      const entry = registerDestructible({
        type: 'gate', x: m.x, y: 0, z: m.z, radius: 1.45, height: 4.1, hp: 35, color: m.color, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
      const parent = findParentWallSeg(m.cx, m.cz, m.radius, m.angle);
      if (parent) parent.attachedIds.push(entry.id);
    }
  }
  if (rubbleMesh) {
    for (let i = 0; i < rubbleMeta.length; i++) {
      const m = rubbleMeta[i];
      const hr = makeInstHideRestore([{ mesh: rubbleMesh, idx: i, orig: saveInstMatrix(rubbleItems[i]) }]);
      const entry = registerDestructible({
        type: 'rubble', x: m.x, y: Math.max(0, m.y - m.size * 0.3), z: m.z, radius: Math.max(0.45, m.size), height: Math.max(0.5, m.size), hp: 10, color: m.color, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
      if (m.pierIdx >= 0) {
        const pierRef = wallGroup.getObjectByName(m.pierIdx === 0 ? 'Breach_Pier_West' : 'Breach_Pier_East');
        if (pierRef) {
          const pEntry = destructibles.find((e) => e.type === 'wall' && e.boxMinX !== undefined && (m.pierIdx === 0 ? e.x < 0 : e.x > 0));
          if (pEntry) pEntry.attachedIds.push(entry.id);
        }
      }
    }
  }
  if (housesMesh && roofsMesh) {
    for (let i = 0; i < houseMeta.length; i++) {
      const m = houseMeta[i];
      const hr = makeInstHideRestore([
        { mesh: housesMesh, idx: i, orig: saveInstMatrix(houseWallItems[i]) },
        { mesh: roofsMesh, idx: i, orig: saveInstMatrix(houseRoofItems[i]) },
      ]);
      registerDestructible({
        type: 'house', x: m.x, y: 0, z: m.z, radius: m.radius, height: m.height, hp: 20, color: m.roofColor, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
    }
  }

  // ============================================================
  // 5. CARDINAL SUPPLY ROADS, WINDING RIVERS & CASCADING WATERFALLS
  // ============================================================
  const roadsGroup = new THREE.Group();
  roadsGroup.name = 'Cardinal_Roads';
  const roadSpans = [
    // South & North roads connecting Mitras <-> Sina <-> Rose <-> Maria
    { x: 0, z: 31, w: 2.8, l: 38 },
    { x: 0, z: 63, w: 2.8, l: 16 },
    { x: 0, z: 86, w: 2.8, l: 14 },
    { x: 0, z: -31, w: 2.8, l: 38 },
    { x: 0, z: -63, w: 2.8, l: 16 },
    { x: 0, z: -86, w: 2.8, l: 14 },
    // East & West roads
    { x: 31, z: 0, w: 38, l: 2.8 },
    { x: 63, z: 0, w: 16, l: 2.8 },
    { x: 86, z: 0, w: 14, l: 2.8 },
    { x: -31, z: 0, w: 38, l: 2.8 },
    { x: -63, z: 0, w: 16, l: 2.8 },
    { x: -86, z: 0, w: 14, l: 2.8 },
  ];
  for (const rs of roadSpans) {
    const rm = new THREE.Mesh(new THREE.PlaneGeometry(rs.w, rs.l).rotateX(-Math.PI / 2), roadMat);
    rm.position.set(rs.x, 0.038, rs.z);
    rm.receiveShadow = true;
    roadsGroup.add(rm);
  }
  group.add(roadsGroup);

  // Build rivers with animated GLSL water shader nested inside earthy/stone banks
  const waterGroup = new THREE.Group();
  waterGroup.name = 'Rivers_And_Waterfalls';
  for (let i = 0; i < allRiverPaths.length; i++) {
    const rv = allRiverPaths[i];
    const samples = i === 1 ? 48 : 96;
    const { geometry: bankGeo } = buildRiverRibbon(rv.pts, () => rv.w + 0.72, 0.028, samples);
    const bankMesh = new THREE.Mesh(bankGeo, riverBankMat);
    bankMesh.name = `RiverBank_${i}`;
    bankMesh.receiveShadow = true;
    waterGroup.add(bankMesh);

    const { geometry } = buildRiverRibbon(rv.pts, () => rv.w, 0.06, samples);
    const mesh = new THREE.Mesh(geometry, waterMat);
    mesh.name = `River_${i}`;
    mesh.receiveShadow = true;
    waterGroup.add(mesh);
    waterMeshes.push(mesh);
  }

  // Build 3 dramatic cascading waterfalls plunging off Sky Island rim into clouds!
  const waterfallDefs = [
    { name: 'Waterfall_South_Hero', x: 11.8, z: southRim - 0.1, dx: 0.08, dz: 1.0, tw: 2.35, bw: 9.2, drop: 64.0, out: 4.4 },
    { name: 'Waterfall_East', x: eastRim - 0.1, z: 14.2, dx: 1.0, dz: 0.05, tw: 2.25, bw: 7.8, drop: 58.0, out: 4.0 },
    { name: 'Waterfall_West', x: -westRim + 0.1, z: -14.0, dx: -1.0, dz: -0.04, tw: 2.15, bw: 7.4, drop: 56.0, out: 3.9 },
  ];
  for (const wf of waterfallDefs) {
    const geo = buildWaterfallSheet(wf.x, wf.z, wf.dx, wf.dz, wf.tw, wf.bw, wf.drop, wf.out, 28);
    const mesh = new THREE.Mesh(geo, waterfallMat);
    mesh.name = wf.name;
    waterGroup.add(mesh);
    waterfallMeshes.push(mesh);

    // Subtle secondary translucent mist veil slightly forward of the core waterfall
    const veilGeo = buildWaterfallSheet(wf.x, wf.z, wf.dx, wf.dz, wf.tw * 1.35, wf.bw * 1.3, wf.drop * 0.92, wf.out + 0.75, 18);
    const veilMesh = new THREE.Mesh(veilGeo, waterfallMat);
    veilMesh.name = `${wf.name}_MistVeil`;
    waterGroup.add(veilMesh);
    waterfallMeshes.push(veilMesh);
  }
  group.add(waterGroup);

  // ============================================================
  // 6. TITAN FORESTS (~2,250 4-TIER ASYMMETRIC SPRUCE TREES + WIND SWAY)
  // ============================================================
  const trunkGeo = new THREE.CylinderGeometry(0.10, 0.18, 1.55, 5);
  trunkGeo.translate(0, 0.68, 0);
  const spruceGeo = createSpruceFoliageGeometry();

  const treeTrunkItems = [];
  const treeFoliageItems = [];
  const forestPalette = [0x2a4e29, 0x355c31, 0x3f6735, 0x264628, 0x456b38, 0x2e542e];

  const TARGET_TREES = 2250;
  let attempts = 0;
  while (treeTrunkItems.length < TARGET_TREES && attempts < 22000) {
    attempts++;
    const a = rng() * Math.PI * 2;
    const rimR = getIslandRimRadius(a);
    const u = rng();
    const rr = 14.5 + Math.sqrt(u) * (rimR - 18.2);
    const px = Math.cos(a) * rr;
    const pz = Math.sin(a) * rr;

    const cluster = fbm2D(px * 0.042, pz * 0.042, 3, 4201);
    if (cluster < 0.43) continue;

    if (Math.abs(rr - CONFIG.R_SINA) < T + 2.0) continue;
    if (Math.abs(rr - CONFIG.R_ROSE) < T + 2.0) continue;
    if (Math.abs(rr - CONFIG.R_MARIA) < T + 2.0) continue;
    if (Math.abs(px) < 3.6 || Math.abs(pz) < 3.6) continue;
    if (Math.hypot(px, pz - CONFIG.TITAN_POS.z) < 9.5) continue;
    if (pz > 113.0 && Math.abs(px) < 12.0) continue;

    let blocked = false;
    for (const d of districts) {
      if (isInsideDistrict(px, pz, d, 2.7)) { blocked = true; break; }
    }
    if (blocked) continue;
    for (const rv of allRiverPaths) {
      if (distToPolyline(px, pz, rv.pts) < rv.w * 0.5 + 1.85) { blocked = true; break; }
    }
    if (blocked) continue;

    const py = getFlatGroundY(px, pz);
    const isOuterForest = rr > CONFIG.R_ROSE + 4 && rr < CONFIG.R_MARIA - 4;
    const sc = isOuterForest ? (0.86 + rng() * 0.74) : (0.68 + rng() * 0.60);
    const ry = rng() * Math.PI * 2;
    const leanX = (rng() - 0.5) * 0.06;
    const leanZ = (rng() - 0.5) * 0.06;
    const cTree = forestPalette[Math.floor(rng() * forestPalette.length)];

    treeMeta.push({ x: px, y: py, z: pz, scale: sc, color: cTree });
    pushInst(treeTrunkItems, px, py - 0.06, pz, leanX, ry, leanZ, sc, sc, sc, 0x4b3626);
    pushInst(treeFoliageItems, px, py - 0.06, pz, leanX, ry, leanZ, sc, sc * (0.94 + rng() * 0.16), sc, cTree);
  }

  const trunksMesh = createInstancedMesh(trunkGeo, trunkMat, treeTrunkItems, false, true);
  const foliageMesh = createInstancedMesh(spruceGeo, spruceFoliageMat, treeFoliageItems, true, true);
  const forestGroup = new THREE.Group();
  forestGroup.name = 'Titan_Forests';
  if (trunksMesh) forestGroup.add(trunksMesh);
  if (foliageMesh) forestGroup.add(foliageMesh);
  group.add(forestGroup);

  if (trunksMesh && foliageMesh) {
    for (let i = 0; i < treeMeta.length; i++) {
      const m = treeMeta[i];
      const hr = makeInstHideRestore([
        { mesh: trunksMesh, idx: i, orig: saveInstMatrix(treeTrunkItems[i]) },
        { mesh: foliageMesh, idx: i, orig: saveInstMatrix(treeFoliageItems[i]) },
      ]);
      registerDestructible({
        type: 'tree', x: m.x, y: m.y, z: m.z, radius: 1.05 * m.scale, height: 4.5 * m.scale, hp: 12, color: m.color, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
    }
  }

  // ============================================================
  // 7. GROUND MICRO-DETAIL: GRASS TUFTS + LIMESTONE FIELD BOULDERS
  // ============================================================
  const tuftGeo = createGrassTuftGeometry();
  const tuftItems = [];
  const tuftPalette = [0x6e8c45, 0x7e994f, 0x5f7b3b, 0x8ea155, 0x708a48];
  const pushGrassRing = (count, cx, cz, rMin, rMax, scLo, scHi, checkBlock = true) => {
    let added = 0;
    let tries = 0;
    while (added < count && tries < count * 8) {
      tries++;
      const ang = rng() * Math.PI * 2;
      const rr = rMin + rng() * (rMax - rMin);
      const gx = cx + Math.cos(ang) * rr;
      const gz = cz + Math.sin(ang) * rr;
      if (Math.hypot(gx, gz) > getIslandRimRadius(Math.atan2(gz, gx)) - 2.5) continue;
      if (checkBlock) {
        if (Math.hypot(gx, gz - CONFIG.TITAN_POS.z) < 2.2) continue;
        let skip = false;
        for (const d of districts) {
          if (isInsideDistrict(gx, gz, d, 1.35)) { skip = true; break; }
        }
        if (skip) continue;
        for (const rv of allRiverPaths) {
          if (distToPolyline(gx, gz, rv.pts) < rv.w * 0.5 + 0.55) { skip = true; break; }
        }
        if (skip) continue;
      }
      const gy = getFlatGroundY(gx, gz);
      const sc = scLo + rng() * (scHi - scLo);
      pushInst(tuftItems, gx, gy, gz, 0, rng() * Math.PI * 2, 0, sc, sc, sc, tuftPalette[Math.floor(rng() * tuftPalette.length)]);
      added++;
    }
  };
  // Hero dense grass tufts framing Shiganshina exterior & Colossal Titan stance
  pushGrassRing(260, 0, 114.5, 2.4, 15.5, 0.85, 1.75, true);
  // Wide meadow tuft scatter around plains & walls
  pushGrassRing(420, 0, 0, 20.0, 116.0, 0.9, 1.8, true);

  const grassTuftMesh = createInstancedMesh(tuftGeo, grassTuftMat, tuftItems, false, true);
  if (grassTuftMesh) {
    grassTuftMesh.name = 'Meadow_Grass_Tufts';
    group.add(grassTuftMesh);
  }

  // Scattered weathered limestone field boulders near Shiganshina exterior & riverbanks
  const fieldRockItems = [];
  for (let i = 0; i < 65; i++) {
    const isHero = i < 24;
    const ang = isHero ? (rng() * Math.PI) : (rng() * Math.PI * 2);
    const rr = isHero ? (18.2 + rng() * 9.5) : (26 + rng() * 88);
    const rx = isHero ? (Math.cos(ang) * rr * 0.95) : (Math.cos(ang) * rr);
    const rz = isHero ? (96.0 + Math.sin(ang) * rr * 0.6 + 10.5) : (Math.sin(ang) * rr);
    if (Math.hypot(rx, rz) > getIslandRimRadius(Math.atan2(rz, rx)) - 3.5) continue;
    if (Math.hypot(rx, rz - CONFIG.TITAN_POS.z) < 5.5) continue;
    let skip = false;
    for (const d of districts) if (isInsideDistrict(rx, rz, d, 2.1)) { skip = true; break; }
    if (Math.abs(Math.hypot(rx, rz) - CONFIG.R_SINA) < 3.0 || Math.abs(Math.hypot(rx, rz) - CONFIG.R_ROSE) < 3.0 || Math.abs(Math.hypot(rx, rz) - CONFIG.R_MARIA) < 3.0) skip = true;
    for (const rv of allRiverPaths) if (distToPolyline(rx, rz, rv.pts) < rv.w * 0.5 + 0.9) skip = true;
    if (skip) continue;
    const s = 0.45 + rng() * 1.15;
    const fy = getFlatGroundY(rx, rz);
    fieldRockMeta.push({ x: rx, y: fy, z: rz, size: s });
    pushInst(fieldRockItems, rx, fy - s * 0.25, rz, rng() * 0.5, rng() * Math.PI, rng() * 0.5, s * 1.2, s * 0.62, s, 0xffffff);
  }
  const fieldRockMesh = createInstancedMesh(rimRockGeo, rimRockMat, fieldRockItems, true, true);
  if (fieldRockMesh) {
    fieldRockMesh.name = 'Field_Boulders';
    group.add(fieldRockMesh);
    for (let i = 0; i < fieldRockMeta.length; i++) {
      const m = fieldRockMeta[i];
      const hr = makeInstHideRestore([{ mesh: fieldRockMesh, idx: i, orig: saveInstMatrix(fieldRockItems[i]) }]);
      registerDestructible({
        type: 'boulder', x: m.x, y: m.y, z: m.z, radius: m.size * 1.05, height: m.size * 0.9, hp: 20, color: 0xa29688, isWallSeg: false,
        ...hr, onDestroy: hr._hide,
      });
    }
  }

  // ============================================================
  // 8. DESTRUCTION, SPATIAL QUERY, COLLISION & RESET API (V4)
  // ============================================================
  function flushDirtyInstMeshes() {
    if (_dirtyInstMeshes.size === 0) return;
    _dirtyInstMeshes.forEach((m) => { m.instanceMatrix.needsUpdate = true; });
    _dirtyInstMeshes.clear();
  }

  function makeDebrisDescriptors(entry) {
    const out = [];
    if (entry.type === 'wall') {
      const count = entry.boxMinX !== undefined ? 10 : 14;
      for (let i = 0; i < count; i++) {
        out.push({
          x: entry.x + (rng() - 0.5) * (entry.boxMinX !== undefined ? 2.2 : 5.4),
          y: 0.8 + rng() * (entry.height - 1.2),
          z: entry.z + (rng() - 0.5) * (entry.boxMinX !== undefined ? 2.4 : 3.0),
          color: i % 3 === 0 ? 0xc2b8a5 : 0xe0d6c4,
          size: 0.55 + rng() * 0.95,
          kind: 'masonry',
        });
      }
    } else if (entry.type === 'house') {
      for (let i = 0; i < 4; i++) {
        out.push({
          x: entry.x + (rng() - 0.5) * 1.1,
          y: 0.35 + rng() * (entry.height * 0.85),
          z: entry.z + (rng() - 0.5) * 1.1,
          color: i < 2 ? entry.color : 0xefe5d4,
          size: 0.32 + rng() * 0.42,
          kind: i < 2 ? 'terracotta' : 'masonry',
        });
      }
    } else if (entry.type === 'tree') {
      for (let i = 0; i < 4; i++) {
        out.push({
          x: entry.x + (rng() - 0.5) * 0.9,
          y: entry.y + 0.6 + rng() * (entry.height * 0.75),
          z: entry.z + (rng() - 0.5) * 0.9,
          color: i === 0 ? 0x4b3626 : entry.color,
          size: i === 0 ? 0.28 + rng() * 0.18 : 0.38 + rng() * 0.38,
          kind: i === 0 ? 'wood' : 'foliage',
        });
      }
    } else if (entry.type === 'tower' || entry.type === 'palace') {
      const count = entry.type === 'palace' ? 22 : 9;
      for (let i = 0; i < count; i++) {
        out.push({
          x: entry.x + (rng() - 0.5) * (entry.radius * 1.4),
          y: 0.6 + rng() * (entry.height * 0.85),
          z: entry.z + (rng() - 0.5) * (entry.radius * 1.4),
          color: i % 4 === 0 ? 0x526273 : 0xe4dbc9,
          size: 0.45 + rng() * 0.8,
          kind: 'masonry',
        });
      }
    } else if (entry.type === 'gate') {
      for (let i = 0; i < 5; i++) {
        out.push({
          x: entry.x + (rng() - 0.5) * 1.4,
          y: 0.5 + rng() * 2.2,
          z: entry.z + (rng() - 0.5) * 1.0,
          color: i === 0 ? 0x3b4149 : 0x8a5f3e,
          size: 0.36 + rng() * 0.42,
          kind: 'wood',
        });
      }
    } else {
      const n = entry.type === 'buttress' ? 4 : 2;
      for (let i = 0; i < n; i++) {
        out.push({
          x: entry.x + (rng() - 0.5) * 0.8,
          y: Math.max(0.3, entry.y + rng() * Math.min(3.5, entry.height)),
          z: entry.z + (rng() - 0.5) * 0.8,
          color: entry.color || 0xd8cebc,
          size: entry.type === 'boulder' ? 0.38 + rng() * 0.42 : 0.32 + rng() * 0.36,
          kind: entry.type === 'boulder' ? 'rock' : 'masonry',
        });
      }
    }
    return out;
  }

  function destroyItemInternal(entry, debrisOut) {
    if (!entry || !entry.intact) return;
    entry.intact = false;
    if (entry._hide) entry._hide();
    const pieces = makeDebrisDescriptors(entry);
    for (let i = 0; i < pieces.length; i++) debrisOut.push(pieces[i]);
    if (entry.attachedIds && entry.attachedIds.length) {
      for (let i = 0; i < entry.attachedIds.length; i++) {
        const child = destructibles[entry.attachedIds[i]];
        if (child && child.intact) destroyItemInternal(child, debrisOut);
      }
    }
  }

  function destroyItem(entry) {
    const debris = [];
    destroyItemInternal(entry, debris);
    flushDirtyInstMeshes();
    return debris;
  }

  function queryDestructiblesInSphere(cx, cy, cz, r) {
    const seen = new Set();
    const results = [];
    const ix0 = Math.floor((cx - r) / GRID_CELL);
    const ix1 = Math.floor((cx + r) / GRID_CELL);
    const iz0 = Math.floor((cz - r) / GRID_CELL);
    const iz1 = Math.floor((cz + r) / GRID_CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const list = spatialGrid.get(gridKey(ix, iz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const id = list[i];
          if (seen.has(id)) continue;
          seen.add(id);
          const e = destructibles[id];
          if (!e.intact) continue;
          if (cy + r < e.y - 0.6 || cy - r > e.y + e.height + 0.6) continue;
          // Precise check for curved wall segments so queries catch entire wall strip
          if (e.isWallSeg && e.segR !== undefined) {
            const dx = cx - e.segCx;
            const dz = cz - e.segCz;
            const ang = wrapAngleNear(Math.atan2(dz, dx), (e.segAngle0 + e.segAngle1) * 0.5);
            const ca = clamp(ang, e.segAngle0, e.segAngle1);
            const qx = e.segCx + Math.cos(ca) * e.segR;
            const qz = e.segCz + Math.sin(ca) * e.segR;
            if (Math.hypot(cx - qx, cz - qz) <= r + e.wallT * 0.55) {
              results.push(e);
            }
          } else if (Math.hypot(cx - e.x, cz - e.z) <= r + e.radius) {
            results.push(e);
          }
        }
      }
    }
    return results;
  }

  function resolveWallCollision(px, pz, footRadius = 2.55) {
    let x = px;
    let z = pz;
    let hitWall = false;
    let wallEntry = null;
    const searchR = footRadius + 4.5;

    for (let iter = 0; iter < 2; iter++) {
      const seen = new Set();
      const ix0 = Math.floor((x - searchR) / GRID_CELL);
      const ix1 = Math.floor((x + searchR) / GRID_CELL);
      const iz0 = Math.floor((z - searchR) / GRID_CELL);
      const iz1 = Math.floor((z + searchR) / GRID_CELL);

      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const list = spatialGrid.get(gridKey(ix, iz));
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const id = list[i];
            if (seen.has(id)) continue;
            seen.add(id);
            const e = destructibles[id];
            if (!e.intact) continue;
            if (!e.isWallSeg && e.type !== 'palace') continue;

            if (e.boxMinX !== undefined) {
              // Circle vs AABB (Shiganshina Breach Piers)
              const cx = clamp(x, e.boxMinX, e.boxMaxX);
              const cz = clamp(z, e.boxMinZ, e.boxMaxZ);
              const dx = x - cx;
              const dz = z - cz;
              const dist = Math.hypot(dx, dz);
              if (dist < footRadius) {
                hitWall = true;
                wallEntry = e;
                if (dist > 1e-4) {
                  const push = (footRadius - dist) / dist;
                  x += dx * push;
                  z += dz * push;
                } else {
                  // Push outward South if dead center
                  z = e.boxMaxZ + footRadius;
                }
              }
            } else if (e.segR !== undefined) {
              // Circle vs curved wall arc centerline (gentle corner clearance at open breach end-caps!)
              const dx = x - e.segCx;
              const dz = z - e.segCz;
              const ang = wrapAngleNear(Math.atan2(dz, dx), (e.segAngle0 + e.segAngle1) * 0.5);
              const atEndCap = ang < e.segAngle0 || ang > e.segAngle1;
              const ca = clamp(ang, e.segAngle0, e.segAngle1);
              const qx = e.segCx + Math.cos(ca) * e.segR;
              const qz = e.segCz + Math.sin(ca) * e.segR;
              const vx = x - qx;
              const vz = z - qz;
              const dist = Math.hypot(vx, vz);
              const minDist = atEndCap ? (e.wallT * 0.4 + footRadius * 0.65) : (e.wallT * 0.5 + footRadius);
              if (dist < minDist) {
                hitWall = true;
                wallEntry = e;
                if (dist > 1e-4) {
                  const push = (minDist - dist) / dist;
                  x += vx * push;
                  z += vz * push;
                } else {
                  x += Math.cos(ca) * minDist;
                  z += Math.sin(ca) * minDist;
                }
              }
            } else if (e.type === 'palace') {
              const dx = x - e.x;
              const dz = z - e.z;
              const dist = Math.hypot(dx, dz);
              const minDist = 3.7 + footRadius;
              if (dist < minDist && dist > 1e-4) {
                hitWall = true;
                wallEntry = e;
                const push = (minDist - dist) / dist;
                x += dx * push;
                z += dz * push;
              }
            }
          }
        }
      }
    }
    return { x, z, hitWall, wallEntry };
  }

  function resetDestructibles() {
    for (let i = 0; i < destructibles.length; i++) {
      const e = destructibles[i];
      if (!e.intact) {
        e.intact = true;
        e.hp = e.maxHp;
        if (e._restore) e._restore();
      }
    }
    flushDirtyInstMeshes();
    return destructibles.length;
  }

  const shigDef = districts.find((d) => d.id === 'shiganshina');
  function getZoneName(x, z) {
    if (shigDef && isInsideDistrict(x, z, shigDef, 0.6)) return 'Shiganshina District';
    for (let i = 0; i < districts.length; i++) {
      const d = districts[i];
      if (d.id !== 'shiganshina' && isInsideDistrict(x, z, d, 0.6)) return 'District';
    }
    const r = Math.hypot(x, z);
    if (r <= CONFIG.MITRAS_R + 1.0) return 'Mitras Capital';
    if (r < CONFIG.R_SINA) return 'Inside Wall Sina';
    if (r < CONFIG.R_ROSE) return 'Inside Wall Rose';
    if (r < CONFIG.R_MARIA) return 'Inside Wall Maria';
    return 'Outside Wall Maria';
  }

  const stats = {
    wallsCount: 3,
    wallSegmentCount: wallSegLookup.length + 2, // +2 breach piers
    destructibleCount: destructibles.length,
    districtsCount: districts.length + 1, // 12 + Mitras
    houseCount: houseWallItems.length,
    treeCount: treeTrunkItems.length,
    grassTuftCount: tuftItems.length,
    fieldBoulderCount: fieldRockItems.length,
    merlonCount: merlonItems.length,
    buttressCount: buttressItems.length,
    rubbleCount: rubbleItems.length,
    waterfallCount: waterfallDefs.length,
    satelliteIslets: isletDefs.length,
    islandRadius: CONFIG.R_ISLAND,
    wallRadii: { sina: CONFIG.R_SINA, rose: CONFIG.R_ROSE, maria: CONFIG.R_MARIA },
  };

  function update(time = 0) {
    windUniforms.uWindTime.value = time;
  }

  return {
    group,
    waterMeshes,
    waterfallMeshes,
    windUniforms,
    update,
    breachCenter: new THREE.Vector3(0, 0, CONFIG.OUTER_GATE_Z),
    districtCenters,
    destructibles,
    queryDestructiblesInSphere,
    destroyItem,
    resolveWallCollision,
    resetDestructibles,
    getZoneName,
    stats,
  };
}
