/**
 * V2 Photorealistic Procedural Canvas2D PBR Textures for Attack on Titan — Floating Sky Island.
 * Pure ES module, zero external URLs/CDNs. All tiling textures use periodic
 * (toroidal) noise / Worley rock facets and wrapped strokes for zero seams.
 * Generates 1024×1024 core albedo/height maps + seamless Sobel tangent-space RGB normal maps.
 * Backwards-compatible: preserves all 19 original export keys + adds 7 `*Normal` maps.
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * (3.0 - 2.0 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function tileNoise(u, v, freqX, freqY, seed) {
  const x = u * freqX;
  const y = v * freqY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const x0 = ((ix % freqX) + freqX) % freqX;
  const y0 = ((iy % freqY) + freqY) % freqY;
  const x1 = x0 + 1 === freqX ? 0 : x0 + 1;
  const y1 = y0 + 1 === freqY ? 0 : y0 + 1;

  const n00 = hash2(x0, y0, seed);
  const n10 = hash2(x1, y0, seed);
  const n01 = hash2(x0, y1, seed);
  const n11 = hash2(x1, y1, seed);

  return lerp(lerp(n00, n10, fx), lerp(n01, n11, fx), fy);
}

function tileFbm(u, v, baseX, baseY, octaves, seed) {
  let val = 0.0;
  let amp = 0.5;
  let norm = 0.0;
  let fx = baseX;
  let fy = baseY;
  for (let i = 0; i < octaves; i++) {
    val += tileNoise(u, v, fx, fy, seed + i * 37) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return val / norm;
}

/**
 * Seamless periodic Worley (Voronoi) cellular rock noise.
 * Returns { f1, f2, edge, id } where `edge = f2 - f1` cleanly highlights fracture cracks.
 */
function tileWorley(u, v, cellsX, cellsY, seed, jitter = 0.85) {
  const px = u * cellsX;
  const py = v * cellsY;
  const ix = Math.floor(px);
  const iy = Math.floor(py);

  let f1 = 9.0;
  let f2 = 9.0;
  let id = 0.0;

  for (let dy = -1; dy <= 1; dy++) {
    const cyRaw = iy + dy;
    const cy = ((cyRaw % cellsY) + cellsY) % cellsY;
    for (let dx = -1; dx <= 1; dx++) {
      const cxRaw = ix + dx;
      const cx = ((cxRaw % cellsX) + cellsX) % cellsX;
      const rx = hash2(cx, cy, seed);
      const ry = hash2(cx, cy, seed + 193);
      const ox = (cxRaw + 0.5 + (rx - 0.5) * jitter) - px;
      const oy = (cyRaw + 0.5 + (ry - 0.5) * jitter) - py;
      const d = Math.hypot(ox, oy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash2(cx, cy, seed + 541);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2, edge: f2 - f1, id };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function configureTexture(THREE, canvas, { isColor = true, repeat = true, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Computes a seamless wrapping Sobel tangent-space RGB normal map from a grayscale height canvas.
 * Uses OpenGL / Three.js tangent convention (+X right, +Y up in UV space, +Z out).
 */
function heightToNormalTexture(THREE, heightCanvas, strength = 2.4, { anisotropy = 8 } = {}) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d');
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = makeCanvas(w, h);
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;
  const inv255 = 1.0 / 255.0;

  for (let y = 0; y < h; y++) {
    const ym = y === 0 ? h - 1 : y - 1;
    const yp = y === h - 1 ? 0 : y + 1;
    const rowM = ym * w;
    const row0 = y * w;
    const rowP = yp * w;

    for (let x = 0; x < w; x++) {
      const xm = x === 0 ? w - 1 : x - 1;
      const xp = x === w - 1 ? 0 : x + 1;

      const tl = src[(rowM + xm) * 4] * inv255;
      const tc = src[(rowM + x) * 4] * inv255;
      const tr = src[(rowM + xp) * 4] * inv255;
      const ml = src[(row0 + xm) * 4] * inv255;
      const mr = src[(row0 + xp) * 4] * inv255;
      const bl = src[(rowP + xm) * 4] * inv255;
      const bc = src[(rowP + x) * 4] * inv255;
      const br = src[(rowP + xp) * 4] * inv255;

      const gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
      const gy = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);

      // Canvas +y points down; UV +v points up => flip sign on gy
      let nx = -gx * strength;
      let ny = gy * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const di = (row0 + x) * 4;
      dst[di] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      dst[di + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      dst[di + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      dst[di + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return configureTexture(THREE, outCanvas, { isColor: false, repeat: true, anisotropy });
}

/** Draw callback replicated across 3x3 wrap offsets for crisp seamless decals/lines. */
function drawWrapped(ctx, w, h, fn) {
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      ctx.save();
      ctx.translate(ox * w, oy * h);
      fn();
      ctx.restore();
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 1. HAND-DRESSED ASHLAR LIMESTONE WALLS (1024×1024)                         */
/*    wallMap / wallBump / wallRough / wallNormal                             */
/* -------------------------------------------------------------------------- */
function createWallTextures(THREE) {
  const size = 1024;
  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  const cRough = makeCanvas(size, size);

  const ctx = cMap.getContext('2d');
  const btx = cBump.getContext('2d');
  const rtx = cRough.getContext('2d');
  const rand = mulberry32(101);

  // Recessed warm grey-beige mortar bed
  ctx.fillStyle = '#756f63';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#242424';
  btx.fillRect(0, 0, size, size);
  rtx.fillStyle = '#ededed';
  rtx.fillRect(0, 0, size, size);

  const rows = 20;
  const rowH = size / rows;
  const mortar = 4.2;

  for (let r = 0; r < rows; r++) {
    const cols = r % 4 === 0 ? 7 : r % 3 === 0 ? 8 : r % 2 === 0 ? 10 : 9;
    const baseW = size / cols;
    const offset = ((r * 0.41) % 1) * baseW;

    const weights = [];
    let sumW = 0;
    for (let c = 0; c < cols; c++) {
      const wt = 0.80 + rand() * 0.40;
      weights.push(wt);
      sumW += wt;
    }

    let cursorX = offset;
    const y = r * rowH;
    for (let c = 0; c < cols; c++) {
      const blockW = (weights[c] / sumW) * size;
      const bx = cursorX + mortar * 0.5;
      const by = y + mortar * 0.5;
      const bw = blockW - mortar;
      const bh = rowH - mortar;
      cursorX += blockW;

      const tone = rand();
      const warmCool = (rand() - 0.5) * 14;
      const base = 188 + (tone - 0.5) * 34;
      const cr = clamp(Math.round(base + 8 + warmCool * 0.7), 138, 228);
      const cg = clamp(Math.round(base + 2 + warmCool * 0.3), 132, 220);
      const cb = clamp(Math.round(base - 9 - warmCool * 0.45), 118, 204);

      const bumpBase = clamp(Math.round(174 + (tone - 0.5) * 52), 126, 228);
      const roughBase = clamp(Math.round(196 + (rand() - 0.5) * 42), 156, 240);

      drawWrapped(ctx, size, size, () => {
        ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
        ctx.fillRect(bx, by, bw, bh);

        // Chiseled ashlar bevel lip
        ctx.fillStyle = 'rgba(255,250,236,0.18)';
        ctx.fillRect(bx + 1.5, by + 1.5, bw - 3, 4);
        ctx.fillRect(bx + 1.5, by + 1.5, 3, bh - 3);
        ctx.fillStyle = 'rgba(54,48,40,0.22)';
        ctx.fillRect(bx + 1.5, by + bh - 4.5, bw - 3, 3.5);
        ctx.fillRect(bx + bw - 3.5, by + 1.5, 2.5, bh - 3);

        // Hand-dressed subtle horizontal chisel striations & mineral flecks
        for (let p = 0; p < 12; p++) {
          const px = bx + 4 + rand() * (bw - 8);
          const py = by + 4 + rand() * (bh - 8);
          const pw = 2 + rand() * 6;
          const ph = 1 + rand() * 2.5;
          ctx.fillStyle = rand() > 0.48 ? 'rgba(84,78,68,0.14)' : 'rgba(244,240,228,0.14)';
          ctx.fillRect(px, py, pw, ph);
        }
      });

      drawWrapped(btx, size, size, () => {
        btx.fillStyle = `rgb(${bumpBase},${bumpBase},${bumpBase})`;
        btx.fillRect(bx + 2, by + 2, bw - 4, bh - 4);
        // Chamfered block edge for crisp Sobel normal bevels
        btx.strokeStyle = 'rgb(112,112,112)';
        btx.lineWidth = 2.5;
        btx.strokeRect(bx + 1.25, by + 1.25, bw - 2.5, bh - 2.5);
        btx.strokeStyle = `rgb(${clamp(bumpBase + 26, 0, 255)},${clamp(bumpBase + 26, 0, 255)},${clamp(bumpBase + 26, 0, 255)})`;
        btx.lineWidth = 1.5;
        btx.strokeRect(bx + 3.25, by + 3.25, bw - 6.5, bh - 6.5);
      });

      drawWrapped(rtx, size, size, () => {
        rtx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
        rtx.fillRect(bx, by, bw, bh);
      });
    }
  }

  // Pixel pass: crisp limestone mineral grain, vertical rain streaks, mossy base band
  const img = ctx.getImageData(0, 0, size, size);
  const bImg = btx.getImageData(0, 0, size, size);
  const rImg = rtx.getImageData(0, 0, size, size);
  const d = img.data;
  const bd = bImg.data;
  const rd = rImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const mossMask = clamp((v - 0.64) / 0.36, 0, 1);
    const topWeath = clamp((0.16 - v) / 0.16, 0, 1);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const grain = tileFbm(u, v, 32, 32, 2, 211) - 0.5;
      const micro = tileNoise(u, v, 64, 64, 241) - 0.5;
      const streak = tileFbm(u, v, 20, 2, 3, 307);
      const grime = clamp((streak - 0.46) * 1.4, 0, 0.34);

      let r = d[idx] + grain * 24 + micro * 12 - grime * 44;
      let g = d[idx + 1] + grain * 22 + micro * 11 - grime * 42;
      let b = d[idx + 2] + grain * 18 + micro * 10 - grime * 40;

      const crestShade = topWeath * streak * 0.22;
      r *= 1.0 - crestShade;
      g *= 1.0 - crestShade;
      b *= 1.0 - crestShade;

      const mossPatch = tileFbm(u, v, 10, 8, 3, 409);
      const moss = mossMask * clamp((mossPatch - 0.36) * 1.7, 0, 0.72);
      if (moss > 0.0) {
        r = lerp(r, 80, moss * 0.58);
        g = lerp(g, 98, moss * 0.58);
        b = lerp(b, 58, moss * 0.58);
        const rMoss = clamp(rd[idx] + moss * 34, 0, 255);
        rd[idx] = rd[idx + 1] = rd[idx + 2] = rMoss;
      }

      d[idx] = clamp(r, 0, 255);
      d[idx + 1] = clamp(g, 0, 255);
      d[idx + 2] = clamp(b, 0, 255);

      const bVal = clamp(bd[idx] + grain * 34 + micro * 18 - grime * 14, 0, 255);
      bd[idx] = bd[idx + 1] = bd[idx + 2] = bVal;
    }
  }
  ctx.putImageData(img, 0, 0);
  btx.putImageData(bImg, 0, 0);
  rtx.putImageData(rImg, 0, 0);

  return {
    wallMap: configureTexture(THREE, cMap, { isColor: true }),
    wallBump: configureTexture(THREE, cBump, { isColor: false }),
    wallRough: configureTexture(THREE, cRough, { isColor: false }),
    wallNormal: heightToNormalTexture(THREE, cBump, 2.8),
  };
}

/* -------------------------------------------------------------------------- */
/* 2. TERRACOTTA SHINGLE ROOFS (1024×1024)                                    */
/*    roofMap / roofBump / roofNormal                                         */
/* -------------------------------------------------------------------------- */
function createRoofTextures(THREE) {
  const size = 1024;
  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  const ctx = cMap.getContext('2d');
  const btx = cBump.getContext('2d');
  const rand = mulberry32(202);

  ctx.fillStyle = '#7b3220';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#242424';
  btx.fillRect(0, 0, size, size);

  const rows = 24;
  const cols = 20;
  const rowH = size / rows;
  const tileW = size / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (tileW * 0.5);
    const y = r * rowH;

    for (let c = -1; c <= cols + 1; c++) {
      const x = c * tileW + offset;
      const vShift = rand();
      const aged = rand() < 0.14 ? 0.18 : 0.0;
      // Rich warm clay terracotta (#c95e3a – #de774b) with subtle weathered patina
      const cr = clamp(Math.round(lerp(198, 224, vShift) + (rand() - 0.5) * 18 - aged * 34), 160, 240);
      const cg = clamp(Math.round(lerp(92, 120, vShift) + (rand() - 0.5) * 14 - aged * 12), 70, 140);
      const cb = clamp(Math.round(lerp(56, 76, vShift) + (rand() - 0.5) * 10 - aged * 8), 44, 94);

      // Barrel/beaver tile horizontal curvature + vertical overlap gradient
      const hGrad = ctx.createLinearGradient(x, y, x + tileW, y);
      hGrad.addColorStop(0, `rgb(${Math.round(cr * 0.78)},${Math.round(cg * 0.75)},${Math.round(cb * 0.74)})`);
      hGrad.addColorStop(0.35, `rgb(${clamp(cr + 12, 0, 255)},${clamp(cg + 8, 0, 255)},${clamp(cb + 5, 0, 255)})`);
      hGrad.addColorStop(0.65, `rgb(${cr},${cg},${cb})`);
      hGrad.addColorStop(1, `rgb(${Math.round(cr * 0.72)},${Math.round(cg * 0.68)},${Math.round(cb * 0.66)})`);

      ctx.beginPath();
      ctx.moveTo(x + 1.5, y);
      ctx.lineTo(x + tileW - 1.5, y);
      ctx.lineTo(x + tileW - 1.5, y + rowH - 5);
      ctx.quadraticCurveTo(x + tileW * 0.5, y + rowH + 5, x + 1.5, y + rowH - 5);
      ctx.closePath();
      ctx.fillStyle = hGrad;
      ctx.fill();

      // Subtle ridge dirt & overlap under-shadow
      const vShade = ctx.createLinearGradient(x, y, x, y + rowH + 4);
      vShade.addColorStop(0, 'rgba(42,18,10,0.34)');
      vShade.addColorStop(0.24, 'rgba(42,18,10,0.0)');
      vShade.addColorStop(0.84, 'rgba(255,220,188,0.12)');
      vShade.addColorStop(1, 'rgba(38,14,8,0.46)');
      ctx.fillStyle = vShade;
      ctx.fill();

      ctx.strokeStyle = 'rgba(60,22,12,0.38)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Crisp 3D heightfield for normal map (convex barrel arch + overlap step)
      btx.save();
      btx.beginPath();
      btx.moveTo(x + 2, y);
      btx.lineTo(x + tileW - 2, y);
      btx.lineTo(x + tileW - 2, y + rowH - 5);
      btx.quadraticCurveTo(x + tileW * 0.5, y + rowH + 4.5, x + 2, y + rowH - 5);
      btx.closePath();
      btx.clip();

      const bV = btx.createLinearGradient(x, y, x, y + rowH + 4);
      bV.addColorStop(0, '#444');
      bV.addColorStop(0.84, '#dedede');
      bV.addColorStop(1, '#222');
      btx.fillStyle = bV;
      btx.fillRect(x, y, tileW, rowH + 6);

      const bH = btx.createLinearGradient(x, y, x + tileW, y);
      bH.addColorStop(0, 'rgba(0,0,0,0.42)');
      bH.addColorStop(0.5, 'rgba(255,255,255,0.22)');
      bH.addColorStop(1, 'rgba(0,0,0,0.42)');
      btx.fillStyle = bH;
      btx.fillRect(x, y, tileW, rowH + 6);
      btx.restore();
    }
  }

  // Fine weathered clay grain & moss/lichen flecks
  const img = ctx.getImageData(0, 0, size, size);
  const bImg = btx.getImageData(0, 0, size, size);
  const d = img.data;
  const bd = bImg.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      const n = tileFbm(u, v, 12, 12, 3, 512) - 0.5;
      const speck = (tileNoise(u, v, 64, 64, 577) - 0.5) * 16;
      const lichen = clamp((tileFbm(u, v, 16, 16, 2, 593) - 0.72) * 3.0, 0, 0.35);

      let r = d[idx] + n * 24 + speck;
      let g = d[idx + 1] + n * 18 + speck * 0.75;
      let b = d[idx + 2] + n * 14 + speck * 0.55;
      if (lichen > 0) {
        r = lerp(r, 118, lichen * 0.45);
        g = lerp(g, 114, lichen * 0.45);
        b = lerp(b, 82, lichen * 0.45);
      }

      d[idx] = clamp(r, 0, 255);
      d[idx + 1] = clamp(g, 0, 255);
      d[idx + 2] = clamp(b, 0, 255);
      bd[idx] = bd[idx + 1] = bd[idx + 2] = clamp(bd[idx] + speck * 0.9, 0, 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  btx.putImageData(bImg, 0, 0);

  return {
    roofMap: configureTexture(THREE, cMap, { isColor: true }),
    roofBump: configureTexture(THREE, cBump, { isColor: false }),
    roofNormal: heightToNormalTexture(THREE, cBump, 2.9),
  };
}

/* -------------------------------------------------------------------------- */
/* 3. NORDLINGEN HALF-TIMBERED FACADE (512×512, zero people)                  */
/*    facadeMap                                                               */
/* -------------------------------------------------------------------------- */
function createFacadeTexture(THREE) {
  const size = 512;
  const cMap = makeCanvas(size, size);
  const ctx = cMap.getContext('2d');
  const rand = mulberry32(303);

  ctx.fillStyle = '#e7dcc2';
  ctx.fillRect(0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      const n = tileFbm(u, v, 8, 8, 3, 601) - 0.5;
      d[idx] = clamp(228 + n * 26, 185, 248);
      d[idx + 1] = clamp(216 + n * 26, 175, 240);
      d[idx + 2] = clamp(188 + n * 28, 150, 222);
    }
  }
  ctx.putImageData(img, 0, 0);

  const plinthY = size * 0.76;
  ctx.fillStyle = '#a69d8c';
  ctx.fillRect(0, plinthY, size, size - plinthY);
  for (let r = 0; r < 5; r++) {
    const ry = plinthY + r * ((size - plinthY) / 5);
    ctx.strokeStyle = 'rgba(72,66,56,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, ry);
    ctx.lineTo(size, ry);
    ctx.stroke();
    const cols = 6;
    for (let c = 0; c < cols; c++) {
      const rx = ((c + (r % 2) * 0.5) / cols) * size;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx, ry + (size - plinthY) / 5);
      ctx.stroke();
    }
  }

  const beamColor = '#4c3422';
  const beamHi = '#6c4d33';
  function drawBeam(x, y, w, h) {
    ctx.fillStyle = beamColor;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = beamHi;
    ctx.fillRect(x + 1, y + 1, w > h ? w - 2 : 3, w > h ? 3 : h - 2);
  }
  function drawDiag(x1, y1, x2, y2, width = 12) {
    ctx.strokeStyle = beamColor;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.strokeStyle = beamHi;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x1 - 2, y1 - 2);
    ctx.lineTo(x2 - 2, y2 - 2);
    ctx.stroke();
  }

  const stories = [0, size * 0.36, plinthY];
  const bays = 4;
  const bayW = size / bays;

  drawDiag(0, stories[1], bayW * 0.85, 0, 11);
  drawDiag(size, stories[1], size - bayW * 0.85, 0, 11);
  drawDiag(bayW, plinthY, bayW * 2, stories[1], 10);
  drawDiag(bayW * 3, plinthY, bayW * 2, stories[1], 10);
  drawDiag(0, stories[1] + 10, bayW * 0.48, plinthY - 6, 9);
  drawDiag(size, stories[1] + 10, size - bayW * 0.48, plinthY - 6, 9);

  drawBeam(0, 0, size, 14);
  drawBeam(0, stories[1] - 9, size, 18);
  drawBeam(0, plinthY - 8, size, 16);
  drawBeam(0, size * 0.19, size, 9);
  drawBeam(0, size * 0.56, size, 9);

  for (let i = 0; i <= bays; i++) {
    const px = i * bayW - (i === bays ? 14 : i === 0 ? 0 : 7);
    drawBeam(px, 0, 14, plinthY);
  }

  function drawArchedWindow(cx, bottomY, winW, winH, litChance = 0.2) {
    const archR = winW * 0.5;
    const rectH = winH - archR;
    const left = cx - archR;
    const topRect = bottomY - rectH;

    ctx.fillStyle = 'rgba(35,24,14,0.34)';
    ctx.beginPath();
    ctx.arc(cx + 2, topRect + 2, archR + 4, Math.PI, 0);
    ctx.lineTo(left + winW + 6, bottomY + 5);
    ctx.lineTo(left - 2, bottomY + 5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#5a3e29';
    ctx.fillRect(left - 11, topRect, 9, rectH);
    ctx.fillRect(left + winW + 2, topRect, 9, rectH);

    ctx.fillStyle = '#402c1c';
    ctx.beginPath();
    ctx.arc(cx, topRect, archR + 3, Math.PI, 0);
    ctx.lineTo(left + winW + 3, bottomY + 2);
    ctx.lineTo(left - 3, bottomY + 2);
    ctx.closePath();
    ctx.fill();

    const lit = rand() < litChance;
    const gGrad = ctx.createLinearGradient(left, topRect - archR, left, bottomY);
    if (lit) {
      gGrad.addColorStop(0, '#6e522e');
      gGrad.addColorStop(1, '#312518');
    } else {
      gGrad.addColorStop(0, '#2a3140');
      gGrad.addColorStop(0.55, '#1d222d');
      gGrad.addColorStop(1, '#14171f');
    }
    ctx.fillStyle = gGrad;
    ctx.beginPath();
    ctx.arc(cx, topRect, archR - 1, Math.PI, 0);
    ctx.lineTo(left + winW - 1, bottomY - 1);
    ctx.lineTo(left + 1, bottomY - 1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(195,215,240,0.14)';
    ctx.beginPath();
    ctx.moveTo(left + 4, topRect - 2);
    ctx.lineTo(left + 12, topRect - 2);
    ctx.lineTo(left + 6, bottomY - 4);
    ctx.lineTo(left + 2, bottomY - 4);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#5a432f';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx, topRect - archR + 1);
    ctx.lineTo(cx, bottomY - 1);
    ctx.moveTo(left + 1, topRect + rectH * 0.42);
    ctx.lineTo(left + winW - 1, topRect + rectH * 0.42);
    ctx.stroke();

    ctx.fillStyle = '#c4baa6';
    ctx.fillRect(left - 6, bottomY, winW + 12, 6);
  }

  for (let b = 0; b < bays; b++) {
    drawArchedWindow((b + 0.5) * bayW, size * 0.30, 38, 66, 0.25);
    drawArchedWindow((b + 0.5) * bayW, size * 0.69, 42, 72, 0.18);
  }

  const doorX = bayW * 1.5 - 24;
  const doorY = plinthY + 18;
  ctx.fillStyle = '#3f2a1a';
  ctx.beginPath();
  ctx.arc(doorX + 24, doorY + 24, 28, Math.PI, 0);
  ctx.lineTo(doorX + 52, size);
  ctx.lineTo(doorX - 4, size);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#6c492e';
  ctx.beginPath();
  ctx.arc(doorX + 24, doorY + 24, 23, Math.PI, 0);
  ctx.lineTo(doorX + 47, size);
  ctx.lineTo(doorX + 1, size);
  ctx.closePath();
  ctx.fill();

  return {
    facadeMap: configureTexture(THREE, cMap, { isColor: true }),
  };
}

/* -------------------------------------------------------------------------- */
/* 4. LUSH MEADOW GRASS, CLOVER & FARMLAND (1024×1024)                        */
/*    terrainMap / terrainBump / terrainNormal                                */
/* -------------------------------------------------------------------------- */
function createTerrainTextures(THREE) {
  const size = 1024;
  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  const ctx = cMap.getContext('2d');
  const btx = cBump.getContext('2d');

  const img = ctx.createImageData(size, size);
  const bImg = btx.createImageData(size, size);
  const d = img.data;
  const bd = bImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const macro = tileFbm(u, v, 4, 4, 3, 701);
      const mid = tileFbm(u, v, 12, 12, 3, 733);
      const tuft = tileFbm(u, v, 40, 40, 2, 769);
      const blade = tileNoise(u, v, 96, 96, 787);

      // Rich natural meadow green palette with sunlit moss & cool deep grass pockets
      let r = lerp(74, 122, macro) + (mid - 0.5) * 28 + (tuft - 0.5) * 20 + (blade - 0.5) * 14;
      let g = lerp(108, 152, macro) + (mid - 0.5) * 26 + (tuft - 0.5) * 22 + (blade - 0.5) * 16;
      let b = lerp(54, 82, macro) + (mid - 0.5) * 14 + (tuft - 0.5) * 12 + (blade - 0.5) * 10;

      // Subtle sunlit moss patches
      const mossPatch = clamp((macro - 0.62) * 2.4, 0, 0.55) * clamp((mid - 0.44) * 2.0, 0, 1);
      r = lerp(r, 128, mossPatch * 0.45);
      g = lerp(g, 156, mossPatch * 0.45);
      b = lerp(b, 72, mossPatch * 0.45);

      // Subtle patchwork golden farmland strips
      const patchU = tileNoise(u, v, 6, 6, 809);
      const patchV = tileNoise(u, v, 6, 6, 821);
      if (patchU > 0.63 && patchV > 0.34 && patchV < 0.78) {
        const furrow = 0.5 + 0.5 * Math.sin((u * 64 + v * 16) * Math.PI * 2);
        const mask = clamp((patchU - 0.63) * 3.0, 0, 0.52);
        r = lerp(r, 146 + furrow * 18, mask);
        g = lerp(g, 138 + furrow * 12, mask);
        b = lerp(b, 74 + furrow * 6, mask);
      }

      // Realistic dry soil & pebble flecks in dips
      const soil = clamp((0.36 - macro) * 2.3, 0, 0.42) * clamp((0.58 - mid) * 2.0, 0, 1);
      r = lerp(r, 124, soil * 0.56);
      g = lerp(g, 108, soil * 0.56);
      b = lerp(b, 78, soil * 0.56);

      d[idx] = clamp(r, 0, 255);
      d[idx + 1] = clamp(g, 0, 255);
      d[idx + 2] = clamp(b, 0, 255);
      d[idx + 3] = 255;

      const bv = clamp(128 + (mid - 0.5) * 62 + (tuft - 0.5) * 86 + (blade - 0.5) * 68, 0, 255);
      bd[idx] = bd[idx + 1] = bd[idx + 2] = bv;
      bd[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  btx.putImageData(bImg, 0, 0);

  // Subtle hand-painted grass blade clusters + sparse clover / wildflower flecks
  const rand = mulberry32(771);
  for (let i = 0; i < 4200; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const len = 3 + rand() * 6;
    const ang = -Math.PI * 0.5 + (rand() - 0.5) * 0.9;
    const ex = gx + Math.cos(ang) * len;
    const ey = gy + Math.sin(ang) * len;
    const light = rand() > 0.45;
    ctx.strokeStyle = light ? 'rgba(154,182,92,0.28)' : 'rgba(56,82,42,0.28)';
    ctx.lineWidth = 1.0 + rand() * 0.8;
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    btx.strokeStyle = light ? 'rgba(218,218,218,0.26)' : 'rgba(84,84,84,0.22)';
    btx.lineWidth = 1.1;
    btx.beginPath();
    btx.moveTo(gx, gy);
    btx.lineTo(ex, ey);
    btx.stroke();
  }

  // Sparse tiny pale wildflowers & clover specks
  for (let i = 0; i < 380; i++) {
    const fx = rand() * size;
    const fy = rand() * size;
    const fr = 1.0 + rand() * 1.4;
    const roll = rand();
    ctx.fillStyle =
      roll < 0.65
        ? 'rgba(232,232,208,0.34)'
        : roll < 0.88
          ? 'rgba(224,202,118,0.32)'
          : 'rgba(176,196,120,0.36)';
    ctx.beginPath();
    ctx.arc(fx, fy, fr, 0, Math.PI * 2);
    ctx.fill();
  }

  return {
    terrainMap: configureTexture(THREE, cMap, { isColor: true }),
    terrainBump: configureTexture(THREE, cBump, { isColor: false }),
    terrainNormal: heightToNormalTexture(THREE, cBump, 1.9),
  };
}

/* -------------------------------------------------------------------------- */
/* 5. BEVELED MEDIEVAL SETTS / FLAGSTONES (1024×1024)                         */
/*    cobbleMap / cobbleBump / cobbleNormal                                   */
/* -------------------------------------------------------------------------- */
function traceRoundedSett(ctx, x, y, w, h, rad, jitter) {
  const r = Math.min(rad, w * 0.28, h * 0.28);
  const j = jitter;
  ctx.beginPath();
  ctx.moveTo(x + r + j[0], y + j[1]);
  ctx.lineTo(x + w - r + j[2], y + j[3]);
  ctx.quadraticCurveTo(x + w, y, x + w + j[4], y + r + j[5]);
  ctx.lineTo(x + w + j[6], y + h - r + j[7]);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r + j[0] * 0.6, y + h + j[1] * 0.6);
  ctx.lineTo(x + r + j[2] * 0.6, y + h + j[3] * 0.6);
  ctx.quadraticCurveTo(x, y + h, x + j[4] * 0.6, y + h - r + j[5] * 0.6);
  ctx.lineTo(x + j[6] * 0.6, y + r + j[7] * 0.6);
  ctx.quadraticCurveTo(x, y, x + r + j[0], y + j[1]);
  ctx.closePath();
}

function createCobbleTextures(THREE) {
  const size = 1024;
  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  const ctx = cMap.getContext('2d');
  const btx = cBump.getContext('2d');
  const rand = mulberry32(404);

  // Dusty warm sand-earth mortar seams (#867c6d)
  ctx.fillStyle = '#867c6d';
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = '#2a2a2a';
  btx.fillRect(0, 0, size, size);

  const rows = 20;
  const rowH = size / rows;
  const seam = 4.6;

  for (let r = 0; r < rows; r++) {
    const cols = r % 3 === 0 ? 11 : r % 2 === 0 ? 13 : 12;
    const baseW = size / cols;
    const offset = ((r * 0.47) % 1) * baseW;
    const y = r * rowH;

    const weights = [];
    let sumW = 0;
    for (let c = 0; c < cols; c++) {
      const wt = 0.78 + rand() * 0.44;
      weights.push(wt);
      sumW += wt;
    }

    let cursorX = offset;
    for (let c = 0; c < cols; c++) {
      const cellW = (weights[c] / sumW) * size;
      const sx = cursorX + seam * 0.5;
      const sy = y + seam * 0.5;
      const sw = cellW - seam;
      const sh = rowH - seam;
      cursorX += cellW;

      const rad = 4.5 + rand() * 4.5;
      const jitter = Array.from({ length: 8 }, () => (rand() - 0.5) * 2.2);

      // Warm ochre-grey medieval granite/limestone setts with occasional damp slate tone
      const damp = rand() < 0.14 ? -18 : 0;
      const t = rand();
      const cr = clamp(Math.round(lerp(158, 198, t) + damp + (rand() - 0.5) * 14), 132, 212);
      const cg = clamp(Math.round(lerp(147, 185, t) + damp + (rand() - 0.5) * 12), 124, 200);
      const cb = clamp(Math.round(lerp(131, 165, t) + damp + (rand() - 0.5) * 12), 112, 180);
      const bVal = clamp(Math.round(182 + (t - 0.5) * 44), 140, 230);

      drawWrapped(ctx, size, size, () => {
        traceRoundedSett(ctx, sx, sy, sw, sh, rad, jitter);
        ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
        ctx.fill();

        const sg = ctx.createLinearGradient(sx, sy, sx, sy + sh);
        sg.addColorStop(0, 'rgba(255,248,228,0.18)');
        sg.addColorStop(0.55, 'rgba(0,0,0,0)');
        sg.addColorStop(1, 'rgba(60,52,42,0.22)');
        ctx.fillStyle = sg;
        ctx.fill();

        ctx.strokeStyle = 'rgba(255,248,236,0.14)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      });

      drawWrapped(btx, size, size, () => {
        traceRoundedSett(btx, sx, sy, sw, sh, rad, jitter);
        btx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        btx.fill();
        btx.strokeStyle = 'rgb(88,88,88)';
        btx.lineWidth = 2.8;
        btx.stroke();
      });
    }
  }

  // Crisp granite mineral grain + dusty mortar speckles
  const img = ctx.getImageData(0, 0, size, size);
  const bImg = btx.getImageData(0, 0, size, size);
  const d = img.data;
  const bd = bImg.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      const n = (tileFbm(u, v, 24, 24, 2, 467) - 0.5) * 20;
      const f = (tileNoise(u, v, 96, 96, 491) - 0.5) * 14;
      d[idx] = clamp(d[idx] + n + f, 0, 255);
      d[idx + 1] = clamp(d[idx + 1] + n + f, 0, 255);
      d[idx + 2] = clamp(d[idx + 2] + n * 0.9 + f * 0.9, 0, 255);
      bd[idx] = bd[idx + 1] = bd[idx + 2] = clamp(bd[idx] + n * 1.2 + f * 0.9, 0, 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  btx.putImageData(bImg, 0, 0);

  return {
    cobbleMap: configureTexture(THREE, cMap, { isColor: true }),
    cobbleBump: configureTexture(THREE, cBump, { isColor: false }),
    cobbleNormal: heightToNormalTexture(THREE, cBump, 2.8),
  };
}

/* -------------------------------------------------------------------------- */
/* 6. FRACTURED GRANITE / LIMESTONE CLIFF ROCK (1024×1024)                    */
/*    ZERO horizontal wood-grain striping! Multi-scale Worley angular facets, */
/*    broken vertical tectonic cracks, subtle lichen/moss pockets.            */
/*    cliffMap / cliffBump / cliffNormal                                      */
/* -------------------------------------------------------------------------- */
function createCliffTextures(THREE) {
  const size = 1024;
  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  const ctx = cMap.getContext('2d');
  const btx = cBump.getContext('2d');

  const img = ctx.createImageData(size, size);
  const bImg = btx.createImageData(size, size);
  const d = img.data;
  const bd = bImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Subtle domain warp breaks straight lines into authentic fractured rock blocks
      const wx = (tileFbm(u, v, 6, 6, 3, 907) - 0.5) * 0.085;
      const wy = (tileFbm(u, v, 6, 6, 3, 919) - 0.5) * 0.085;
      const wu = ((u + wx) % 1.0 + 1.0) % 1.0;
      const wv = ((v + wy) % 1.0 + 1.0) % 1.0;

      // 3-scale periodic Worley angular rock facets (macro ledges, medium blocks, chipped granite)
      const wMacro = tileWorley(wu, wv, 5, 4, 929, 0.88);
      const wMed = tileWorley(wu, wv, 11, 9, 947, 0.90);
      const wFine = tileWorley(wu, wv, 22, 18, 967, 0.92);

      // Broken vertical tectonic cracks (modulated by macro noise so zero continuous lines!)
      const crackMask = smoothstep(0.28, 0.72, tileFbm(u, v, 6, 6, 2, 971));
      const vCrack = clamp((0.11 - wMacro.edge) * 9.0, 0, 1) * 0.75 * crackMask;
      const mCrack = clamp((0.085 - wMed.edge) * 11.0, 0, 1) * 0.55;
      const fCrack = clamp((0.065 - wFine.edge) * 13.0, 0, 1) * 0.30;
      const crack = clamp(vCrack + mCrack + fCrack, 0, 0.92);

      // Facet height + multi-octave mineral grit (zero horizontal sine stripes!)
      const facetTone = wMacro.id * 0.48 + wMed.id * 0.34 + wFine.id * 0.18;
      const grit = tileFbm(u, v, 16, 16, 3, 983);
      const micro = tileNoise(u, v, 64, 64, 991) - 0.5;
      const rockT = clamp(facetTone * 0.52 + grit * 0.38 + (1.0 - wMed.f1) * 0.18, 0, 1);

      // Authentic weathered granite/limestone mineral range (#7a746b – #aca395)
      let r = lerp(120, 174, rockT) + micro * 16;
      let g = lerp(114, 164, rockT) + micro * 15;
      let b = lerp(105, 149, rockT) + micro * 14;

      // Subtle cool slate-grey vs warm ochre mineral pocket variation
      const mineral = tileFbm(u, v, 5, 5, 2, 1009);
      if (mineral > 0.56) {
        const warm = clamp((mineral - 0.56) * 2.5, 0, 0.55);
        r = lerp(r, 170, warm * 0.32);
        g = lerp(g, 154, warm * 0.32);
        b = lerp(b, 132, warm * 0.32);
      } else if (mineral < 0.42) {
        const cool = clamp((0.42 - mineral) * 2.5, 0, 0.55);
        r = lerp(r, 114, cool * 0.35);
        g = lerp(g, 118, cool * 0.35);
        b = lerp(b, 122, cool * 0.35);
      }

      // Dark fractured crevices
      r *= 1.0 - crack * 0.52;
      g *= 1.0 - crack * 0.50;
      b *= 1.0 - crack * 0.46;

      // Subtle weathered lichen / moss pockets inside recessed shelves & upper areas
      const mossNoise = tileFbm(u, v, 10, 10, 3, 1021);
      const mossCrevice = clamp((mossNoise - 0.58) * 2.8, 0, 0.65) * clamp(crack * 0.7 + (1.0 - rockT) * 0.4, 0, 1);
      const lichen = clamp((tileFbm(u, v, 18, 18, 2, 1033) - 0.72) * 3.2, 0, 0.38);
      if (mossCrevice > 0) {
        r = lerp(r, 88, mossCrevice * 0.55);
        g = lerp(g, 108, mossCrevice * 0.55);
        b = lerp(b, 72, mossCrevice * 0.55);
      }
      if (lichen > 0) {
        r = lerp(r, 146, lichen * 0.38);
        g = lerp(g, 154, lichen * 0.38);
        b = lerp(b, 118, lichen * 0.38);
      }

      d[idx] = clamp(r, 0, 255);
      d[idx + 1] = clamp(g, 0, 255);
      d[idx + 2] = clamp(b, 0, 255);
      d[idx + 3] = 255;

      // Sharp angular cliff heightfield for crisp Sobel tangent normal map
      const bevelFacet =
        smoothstep(0.0, 0.16, wMacro.edge) * 0.42 +
        smoothstep(0.0, 0.14, wMed.edge) * 0.34 +
        smoothstep(0.0, 0.12, wFine.edge) * 0.14;
      const height = clamp(
        0.18 + bevelFacet * 0.48 + grit * 0.24 + micro * 0.14 - crack * 0.42 + facetTone * 0.18,
        0.02,
        0.99
      );
      const bv = Math.round(height * 255);
      bd[idx] = bd[idx + 1] = bd[idx + 2] = bv;
      bd[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  btx.putImageData(bImg, 0, 0);

  return {
    cliffMap: configureTexture(THREE, cMap, { isColor: true }),
    cliffBump: configureTexture(THREE, cBump, { isColor: false }),
    cliffNormal: heightToNormalTexture(THREE, cBump, 3.4),
  };
}

/* -------------------------------------------------------------------------- */
/* 7. AGED FORTRESS GATE TIMBER & IRON BANDS (512×512)                        */
/*    woodMap / woodNormal                                                    */
/* -------------------------------------------------------------------------- */
function createWoodTexture(THREE) {
  const size = 512;
  const cMap = makeCanvas(size, size);
  const cHeight = makeCanvas(size, size);
  const ctx = cMap.getContext('2d');
  const htx = cHeight.getContext('2d');
  const rand = mulberry32(505);

  htx.fillStyle = '#808080';
  htx.fillRect(0, 0, size, size);

  const planks = 8;
  const plankW = size / planks;
  for (let p = 0; p < planks; p++) {
    const x = p * plankW;
    const t = rand();
    const pr = clamp(Math.round(lerp(110, 138, t) + (rand() - 0.5) * 10), 96, 152);
    const pg = clamp(Math.round(lerp(74, 95, t) + (rand() - 0.5) * 8), 64, 108);
    const pb = clamp(Math.round(lerp(47, 62, t) + (rand() - 0.5) * 6), 40, 74);
    ctx.fillStyle = `rgb(${pr},${pg},${pb})`;
    ctx.fillRect(x, 0, plankW, size);

    const hBase = Math.round(138 + (t - 0.5) * 24);
    htx.fillStyle = `rgb(${hBase},${hBase},${hBase})`;
    htx.fillRect(x, 0, plankW, size);

    for (let g = 0; g < 26; g++) {
      const gx = x + rand() * plankW;
      const cx1 = gx + (rand() - 0.5) * 7;
      const cx2 = gx + (rand() - 0.5) * 7;
      const isDark = rand() > 0.45;
      ctx.strokeStyle = isDark ? 'rgba(58,36,20,0.28)' : 'rgba(176,128,88,0.20)';
      ctx.lineWidth = 1 + rand() * 1.6;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.bezierCurveTo(cx1, size * 0.33, cx2, size * 0.66, gx, size);
      ctx.stroke();

      htx.strokeStyle = isDark ? 'rgba(92,92,92,0.45)' : 'rgba(182,182,182,0.35)';
      htx.lineWidth = 1.2;
      htx.beginPath();
      htx.moveTo(gx, 0);
      htx.bezierCurveTo(cx1, size * 0.33, cx2, size * 0.66, gx, size);
      htx.stroke();
    }

    ctx.fillStyle = '#382314';
    ctx.fillRect(x, 0, 3, size);
    ctx.fillStyle = 'rgba(195,148,104,0.20)';
    ctx.fillRect(x + 3, 0, 2.5, size);

    htx.fillStyle = '#1e1e1e';
    htx.fillRect(x, 0, 3.5, size);
  }

  const bandYs = [size * 0.14, size * 0.48, size * 0.82];
  for (const by of bandYs) {
    const grad = ctx.createLinearGradient(0, by, 0, by + 28);
    grad.addColorStop(0, '#6a6e76');
    grad.addColorStop(0.5, '#4c5058');
    grad.addColorStop(1, '#31343a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, by, size, 28);

    htx.fillStyle = '#c8c8c8';
    htx.fillRect(0, by + 1, size, 26);

    for (let f = 0; f < 16; f++) {
      ctx.fillStyle = 'rgba(138,76,40,0.26)';
      ctx.fillRect(rand() * size, by + rand() * 26, 4 + rand() * 12, 2 + rand() * 5);
    }

    for (let p = 0; p < planks; p++) {
      const rx = (p + 0.5) * plankW;
      const ry = by + 14;
      ctx.fillStyle = '#25272c';
      ctx.beginPath();
      ctx.arc(rx + 1.5, ry + 1.5, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#858a94';
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.fill();

      const rg = htx.createRadialGradient(rx, ry, 0.5, rx, ry, 5);
      rg.addColorStop(0, '#ffffff');
      rg.addColorStop(0.7, '#d8d8d8');
      rg.addColorStop(1, '#c0c0c0');
      htx.fillStyle = rg;
      htx.beginPath();
      htx.arc(rx, ry, 5, 0, Math.PI * 2);
      htx.fill();
    }
  }

  return {
    woodMap: configureTexture(THREE, cMap, { isColor: true }),
    woodNormal: heightToNormalTexture(THREE, cHeight, 2.2),
  };
}

/* -------------------------------------------------------------------------- */
/* 8. ULTRA-REALISTIC COLOSSAL TITAN MUSCLE FASCICLES (1024×1024)             */
/*    titanMuscleMap / titanMuscleBump / titanMuscleRough / titanMuscleNormal */
/* -------------------------------------------------------------------------- */
function createTitanMuscleTextures(THREE) {
  const size = 1024;
  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  const cRough = makeCanvas(size, size);

  const ctx = cMap.getContext('2d');
  const btx = cBump.getContext('2d');
  const rtx = cRough.getContext('2d');

  const img = ctx.createImageData(size, size);
  const bImg = btx.createImageData(size, size);
  const rImg = rtx.createImageData(size, size);
  const d = img.data;
  const bd = bImg.data;
  const rd = rImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Subtle low-amplitude longitudinal weave (zero wavy zebra stripes!)
      const warp = (tileFbm(u, v, 3, 2, 2, 1103) - 0.5) * 0.028;
      const fu = u + warp;

      // Dense parallel biological muscle fascicles + crisp fine myofibrils
      const fascicle = 0.5 + 0.5 * Math.sin(fu * Math.PI * 36.0 + (tileFbm(u, v, 8, 3, 2, 1129) - 0.5) * 0.45);
      const fiber = 0.5 + 0.5 * Math.sin(fu * Math.PI * 136.0 + tileNoise(u, v, 16, 6, 1117) * 1.1);
      const microStr = 0.5 + 0.5 * Math.sin(fu * Math.PI * 260.0 + tileNoise(u, v, 32, 8, 1141) * 0.8);
      const macroTone = tileFbm(fu, v, 6, 4, 3, 1151);

      // Deep oxblood fissures (#4d0f0d) -> rich arterial crimson (#b52620) -> fleshy crests (#d03c31)
      const shade = clamp(fascicle * 0.36 + fiber * 0.34 + microStr * 0.14 + macroTone * 0.16, 0, 1);
      let r = lerp(77, 198, shade);
      let g = lerp(15, 50, shade);
      let b = lerp(13, 39, shade);

      // Slightly brighter oxygenated crest highlights
      const crest = clamp((shade - 0.72) / 0.28, 0, 1);
      r = lerp(r, 208, crest * 0.55);
      g = lerp(g, 60, crest * 0.55);
      b = lerp(b, 49, crest * 0.55);

      // Crisp narrow dark oxblood fissures between muscle fascicles
      const fissure = clamp((0.24 - fascicle) * 3.3, 0, 1);
      r = lerp(r, 64, fissure * 0.68);
      g = lerp(g, 12, fissure * 0.72);
      b = lerp(b, 11, fissure * 0.70);

      // Restrained thin feathered pale-pink connective fascia (strictly <= 10% coverage, seamless integer freqs!)
      const fasciaNoise = tileFbm(fu, v, 10, 3, 3, 1187);
      const fasciaLine = tileFbm(fu, v, 24, 2, 2, 1213);
      const streakMask = clamp((fasciaNoise - 0.55) * 4.2, 0, 1) * clamp((fasciaLine - 0.44) * 3.1, 0, 1);
      const thinFascia = clamp((fiber - 0.84) / 0.16, 0, 1) * clamp((fasciaNoise - 0.50) * 3.0, 0, 1);
      const sinew = clamp(streakMask * 0.80 + thinFascia * 0.44, 0, 0.86);

      if (sinew > 0.0) {
        r = lerp(r, 226, sinew * 0.74);
        g = lerp(g, 190, sinew * 0.74);
        b = lerp(b, 178, sinew * 0.74);
      }

      d[idx] = clamp(r, 0, 255);
      d[idx + 1] = clamp(g, 0, 255);
      d[idx + 2] = clamp(b, 0, 255);
      d[idx + 3] = 255;

      // Crisp fine biological fiber heightfield
      const bump = clamp(102 + fascicle * 58 + fiber * 54 + microStr * 22 + sinew * 26 - fissure * 50, 0, 255);
      bd[idx] = bd[idx + 1] = bd[idx + 2] = bump;
      bd[idx + 3] = 255;

      // Moist steaming tissue roughness strictly inside [0.36, 0.74] => [92, 189]
      const roughNorm = clamp(lerp(0.73, 0.39, fiber * 0.48 + sinew * 0.52) + fissure * 0.08 - macroTone * 0.05, 0.36, 0.74);
      const roughByte = Math.round(roughNorm * 255);
      rd[idx] = rd[idx + 1] = rd[idx + 2] = roughByte;
      rd[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  btx.putImageData(bImg, 0, 0);
  rtx.putImageData(rImg, 0, 0);

  return {
    titanMuscleMap: configureTexture(THREE, cMap, { isColor: true }),
    titanMuscleBump: configureTexture(THREE, cBump, { isColor: false }),
    titanMuscleRough: configureTexture(THREE, cRough, { isColor: false }),
    titanMuscleNormal: heightToNormalTexture(THREE, cBump, 2.3),
  };
}

/* -------------------------------------------------------------------------- */
/* 9. TITAN BONE / JAW / VERTEBRAE (512×512)                                  */
/*    titanBoneMap                                                            */
/* -------------------------------------------------------------------------- */
function createTitanBoneTexture(THREE) {
  const size = 512;
  const cMap = makeCanvas(size, size);
  const ctx = cMap.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const macro = tileFbm(u, v, 5, 5, 3, 1301);
      const stria = tileFbm(u, v, 24, 6, 2, 1327);
      const pore = tileNoise(u, v, 40, 40, 1361);
      const stain = clamp((0.46 - macro) * 1.9, 0, 0.5);

      let r = lerp(224, 200, stain) + (stria - 0.5) * 18 - (pore < 0.14 ? 14 : 0);
      let g = lerp(212, 180, stain) + (stria - 0.5) * 16 - (pore < 0.14 ? 16 : 0);
      let b = lerp(190, 154, stain) + (stria - 0.5) * 14 - (pore < 0.14 ? 18 : 0);

      d[idx] = clamp(r, 0, 255);
      d[idx + 1] = clamp(g, 0, 255);
      d[idx + 2] = clamp(b, 0, 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return {
    titanBoneMap: configureTexture(THREE, cMap, { isColor: true }),
  };
}

/* -------------------------------------------------------------------------- */
/* 10. SOFT ORGANIC RADIAL SPRITES (steamSprite & cloudSprite)                */
/*     Guaranteed zero hard box edges (alpha strictly 0 at outer margin!)     */
/* -------------------------------------------------------------------------- */
function createOrganicSprite(THREE, seed, lobes, warmTint = false) {
  const size = 256;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const rand = mulberry32(seed);
  const half = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < lobes; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = Math.pow(rand(), 0.72) * (size * 0.18);
    const px = half + Math.cos(ang) * dist;
    const py = half + Math.sin(ang) * dist;
    const rad = size * (0.14 + rand() * 0.15);
    const alpha = 0.22 + rand() * 0.26;

    const grad = ctx.createRadialGradient(px, py, rad * 0.08, px, py, rad);
    if (warmTint) {
      grad.addColorStop(0.0, `rgba(255,250,238,${alpha})`);
      grad.addColorStop(0.45, `rgba(248,242,232,${alpha * 0.62})`);
      grad.addColorStop(0.8, `rgba(232,226,218,${alpha * 0.18})`);
      grad.addColorStop(1.0, 'rgba(232,226,218,0)');
    } else {
      grad.addColorStop(0.0, `rgba(255,255,255,${alpha})`);
      grad.addColorStop(0.48, `rgba(244,247,252,${alpha * 0.64})`);
      grad.addColorStop(0.82, `rgba(222,230,242,${alpha * 0.16})`);
      grad.addColorStop(1.0, 'rgba(222,230,242,0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(half, half, size * 0.06, half, half, half * 0.96);
  mask.addColorStop(0.0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.62, 'rgba(255,255,255,0.86)');
  mask.addColorStop(0.88, 'rgba(255,255,255,0.2)');
  mask.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  return configureTexture(THREE, c, { isColor: true, repeat: false, anisotropy: 4 });
}

/**
 * Generates and returns the complete V2 suite of procedural PBR textures
 * (19 original keys + 7 seamless tangent-space RGB normal maps = 26 exports).
 */
export function createAllTextures(THREE) {
  const wall = createWallTextures(THREE);
  const roof = createRoofTextures(THREE);
  const facade = createFacadeTexture(THREE);
  const terrain = createTerrainTextures(THREE);
  const cobble = createCobbleTextures(THREE);
  const cliff = createCliffTextures(THREE);
  const wood = createWoodTexture(THREE);
  const muscle = createTitanMuscleTextures(THREE);
  const bone = createTitanBoneTexture(THREE);

  const steamSprite = createOrganicSprite(THREE, 808, 22, true);
  const cloudSprite = createOrganicSprite(THREE, 909, 28, false);

  return {
    ...wall,
    ...roof,
    ...facade,
    ...terrain,
    ...cobble,
    ...cliff,
    ...wood,
    ...muscle,
    ...bone,
    steamSprite,
    cloudSprite,
  };
}
