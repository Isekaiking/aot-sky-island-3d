import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export const DEFAULT_SUN_DIR = new THREE.Vector3(-0.616, 0.72, -0.788).normalize();
export const WIND_DIR = new THREE.Vector3(0.85, 0.0, -0.52).normalize();

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeFallbackSoftSprite() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(255,250,242,0.58)');
  g.addColorStop(0.7, 'rgba(240,234,226,0.18)');
  g.addColorStop(1.0, 'rgba(240,234,226,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Loads the CC0 Poly Haven 2K sunny pure blue-sky HDRI via HDRLoader (FloatType),
 * locates the brightest real sun pixel in the upper sky hemisphere (v >= 0.5),
 * rotates both the sky background sphere and PMREM environment to place the Sun cleanly
 * at targetAzimuthDeg (default -128°, WNW left-front from Behind Titan), and returns
 * the exact mathematically locked sunDir unit vector + crisp sky sphere + PMREM env RT.
 */
export async function loadBlueSkyHDRI(renderer, url = './assets/sky_env_2k.hdr', targetAzimuthDeg = -128) {
  const loader = new HDRLoader();
  loader.setDataType(THREE.FloatType);
  const hdrTex = await loader.loadAsync(url);
  hdrTex.mapping = THREE.EquirectangularReflectionMapping;
  hdrTex.minFilter = THREE.LinearFilter;
  hdrTex.magFilter = THREE.LinearFilter;
  hdrTex.needsUpdate = true;

  const { width, height, data } = hdrTex.image;
  // Weighted centroid around peak bright sun cluster in upper sky (row 0 = zenith, flipY = true)
  let maxLum = -1;
  let peakX = 0;
  let peakY = 0;
  const upperRows = Math.floor(height * 0.5);

  for (let y = 0; y < upperRows; y++) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = rowOff + x * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > maxLum) {
        maxLum = lum;
        peakX = x;
        peakY = y;
      }
    }
  }

  // Refine centroid using bright pixels near the peak to avoid single-pixel noise
  const thresh = Math.max(maxLum * 0.65, 2.0);
  let sumW = 0;
  let sumSin = 0;
  let sumCos = 0;
  let sumV = 0;
  for (let y = Math.max(0, peakY - 24); y < Math.min(upperRows, peakY + 25); y++) {
    const v = 1.0 - (y + 0.5) / height;
    const rowOff = y * width * 4;
    for (let dx = -24; dx <= 24; dx++) {
      const x = (peakX + dx + width) % width;
      const i = rowOff + x * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum >= thresh) {
        const u = (x + 0.5) / width;
        const phi = (u - 0.5) * Math.PI * 2;
        sumW += lum;
        sumCos += Math.cos(phi) * lum;
        sumSin += Math.sin(phi) * lum;
        sumV += v * lum;
      }
    }
  }

  const sunU = sumW > 0 ? (Math.atan2(sumSin, sumCos) / (Math.PI * 2) + 0.5 + 1.0) % 1.0 : (peakX + 0.5) / width;
  const sunV = sumW > 0 ? sumV / sumW : 1.0 - (peakY + 0.5) / height;

  // Invert Three.js equirectUv(dir):
  //   u = atan(dir.z, dir.x) / (2*PI) + 0.5
  //   v = asin(dir.y) / PI + 0.5
  const rawPhi = (sunU - 0.5) * Math.PI * 2;
  const sunElev = (sunV - 0.5) * Math.PI;
  const cosE = Math.cos(sunElev);
  const rawSunDir = new THREE.Vector3(cosE * Math.cos(rawPhi), Math.sin(sunElev), cosE * Math.sin(rawPhi)).normalize();

  // Rotate around +Y so sun lands at targetAzimuthDeg.
  // applyAxisAngle(+Y, rotY) shifts atan2(z, x) by -rotY, so rotY = rawPhi - targetRad.
  const targetRad = (targetAzimuthDeg * Math.PI) / 180;
  const rotY = rawPhi - targetRad;
  const sunDir = rawSunDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY).normalize();

  // Build crisp 2K HDR sky dome sphere rotated EXACTLY by rotY (avoids tEquirect ignoring backgroundRotation!)
  const skyGeo = new THREE.SphereGeometry(1650, 64, 40);
  const skyMat = new THREE.ShaderMaterial({
    name: 'HDRIBlueSkyDome',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      tEquirect: { value: hdrTex },
      uIntensity: { value: 0.90 },
      uMaxLuminance: { value: 5.5 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tEquirect;
      uniform float uIntensity;
      uniform float uMaxLuminance;
      varying vec3 vLocalDir;

      const float RECIPROCAL_PI = 0.3183098861837907;
      const float RECIPROCAL_PI2 = 0.15915494309189535;

      void main() {
        vec3 d = normalize(vLocalDir);
        float u = atan(d.z, d.x) * RECIPROCAL_PI2 + 0.5;
        float v = asin(clamp(d.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5;
        vec3 col = texture2D(tEquirect, vec2(u, v)).rgb * uIntensity;

        // Soft roll-off ONLY on extreme raw HDR sun pixels so blue sky & white clouds stay vivid with zero white washout
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        if (lum > uMaxLuminance) {
          col *= (uMaxLuminance + (lum - uMaxLuminance) * 0.12) / max(lum, 1e-4);
        }

        // Gentle sky richness preserve near horizon below the cloud sea
        if (d.y < -0.08) {
          float below = clamp((-d.y - 0.08) / 0.55, 0.0, 1.0);
          vec3 cloudBounce = vec3(0.50, 0.62, 0.78);
          col = mix(col, cloudBounce, smoothstep(0.0, 1.0, below) * 0.65);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'HDRIBlueSkySphere';
  skyMesh.rotation.y = rotY;
  skyMesh.frustumCulled = false;

  // Bake physically accurate PMREM environment cubemap from the SAME HDRI
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(hdrTex);
  pmrem.dispose();

  return {
    mesh: skyMesh,
    hdrTex,
    envRT,
    rotY,
    sunDir,
    info: {
      loaded: true,
      url,
      width,
      height,
      sunUV: [Number(sunU.toFixed(4)), Number(sunV.toFixed(4))],
      rotY: Number(rotY.toFixed(5)),
      rotYDeg: Number(((rotY * 180) / Math.PI).toFixed(2)),
      sunElevationDeg: Number(((sunElev * 180) / Math.PI).toFixed(2)),
      sunAzimuthDeg: Number(((Math.atan2(sunDir.z, sunDir.x) * 180) / Math.PI).toFixed(2)),
      peakLuminance: Number(maxLum.toFixed(2)),
      rawSunDir: [Number(rawSunDir.x.toFixed(4)), Number(rawSunDir.y.toFixed(4)), Number(rawSunDir.z.toFixed(4))],
    },
    update() {},
  };
}

/**
 * Restrained glowing solar disc + soft Mie corona sprite placed strictly at sunDir * dist.
 */
export function createSunSprite(sunDir = DEFAULT_SUN_DIR) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const g = ctx.createRadialGradient(cx, cx, 2, cx, cx, cx);
  g.addColorStop(0.0, 'rgba(255, 252, 235, 1.0)');
  g.addColorStop(0.06, 'rgba(255, 240, 195, 0.95)');
  g.addColorStop(0.16, 'rgba(255, 224, 155, 0.42)');
  g.addColorStop(0.42, 'rgba(255, 212, 140, 0.12)');
  g.addColorStop(1.0, 'rgba(255, 210, 140, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    color: new THREE.Color('#fff5dc'),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    depthTest: true,
    fog: false,
    blending: THREE.AdditiveBlending,
  });

  const sprite = new THREE.Sprite(mat);
  sprite.name = 'RealSolarDisc';
  sprite.scale.setScalar(260);
  sprite.position.copy(sunDir).normalize().multiplyScalar(1420);
  sprite.renderOrder = -3;
  return sprite;
}

function configurePhysicalSky(sky, sunDir, scale, showSunDisc) {
  sky.scale.setScalar(scale);
  const u = sky.material.uniforms;
  u.turbidity.value = 2.3;
  u.rayleigh.value = 1.75;
  u.mieCoefficient.value = 0.0022;
  u.mieDirectionalG.value = 0.78;
  u.cloudScale.value = 0.00018;
  u.cloudSpeed.value = 0.000018;
  u.cloudCoverage.value = 0.34;
  u.cloudDensity.value = 0.32;
  u.cloudElevation.value = 0.55;
  u.showSunDisc.value = showSunDisc ? 1 : 0;
  u.sunPosition.value.copy(sunDir).normalize().multiplyScalar(1000);
  sky.material.depthWrite = false;
  sky.material.fog = false;
}

/**
 * Procedural Sky fallback if HDRI ever fails to load.
 */
export function createSkyDome(sunDir = DEFAULT_SUN_DIR) {
  const dir = sunDir.clone().normalize();
  const sky = new Sky();
  sky.name = 'PhysicalSkyDome';
  sky.frustumCulled = false;
  configurePhysicalSky(sky, dir, 1800, false);

  return {
    mesh: sky,
    sunDirection: dir,
    update(time) {
      sky.material.uniforms.time.value = time;
    },
  };
}

export function bakeSkyEnvironment(renderer, sunDir = DEFAULT_SUN_DIR) {
  const dir = sunDir.clone().normalize();
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const envSky = new Sky();
  configurePhysicalSky(envSky, dir, 50, false);
  envScene.add(envSky);

  const lowerGeo = new THREE.SphereGeometry(24, 32, 16, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
  const lowerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#c2c0bc'), side: THREE.BackSide });
  envScene.add(new THREE.Mesh(lowerGeo, lowerMat));

  const envRT = pmrem.fromScene(envScene, 0.03);
  lowerGeo.dispose();
  lowerMat.dispose();
  envSky.geometry.dispose();
  envSky.material.dispose();
  pmrem.dispose();
  return envRT;
}

/**
 * Soft cumulus cloud sea BELOW and AROUND the Sky Island, drifting strictly along WIND_DIR!
 * Stays BELOW y = -68 directly under island and OUTSIDE r >= 158 on sides so the blue sky
 * above/behind the island shines cleanly.
 */
export function createCloudSea(cloudSprite, sunDir = DEFAULT_SUN_DIR, windDir = WIND_DIR) {
  const group = new THREE.Group();
  group.name = 'CloudSea';
  const dir = sunDir.clone().normalize();
  const wDir = windDir.clone().setY(0).normalize();
  const sprite = cloudSprite || makeFallbackSoftSprite();

  // 1) Lower continuous painted fBM cloud ocean floor (y = -98)
  const floorUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: dir },
    uWindDir: { value: new THREE.Vector2(wDir.x, wDir.z) },
  };
  const floorGeo = new THREE.PlaneGeometry(1850, 1850, 1, 1);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.ShaderMaterial({
    name: 'CloudOceanFloor',
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: floorUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec2 uWindDir;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      float hash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = rot * p * 2.02 + vec2(2.4, -1.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        // Subtract uWindDir * speed so cloud features advect visibly IN the +uWindDir direction
        vec2 windOffset = uWindDir * (uTime * 0.011);
        vec2 p = vWorldPos.xz * 0.0052 - windOffset;
        float base = fbm(p);
        float detail = fbm(p * 2.7 - windOffset * 0.65);
        float cloud = smoothstep(0.24, 0.80, base * 0.76 + detail * 0.30);

        float litSample = fbm(p + uSunDir.xz * 0.16);
        float ridge = clamp((litSample - base) * 2.9 + 0.52, 0.0, 1.0);

        // Crisp sunlit azure-day cumulus palette: cool periwinkle-blue bellies -> bright pure sunlit white tops
        vec3 shadowCol = vec3(0.49, 0.61, 0.78);
        vec3 midCol = vec3(0.82, 0.87, 0.93);
        vec3 litCol = vec3(1.00, 0.98, 0.94);

        vec3 col = mix(shadowCol, midCol, smoothstep(0.14, 0.62, ridge));
        col = mix(col, litCol, smoothstep(0.48, 0.92, ridge) * 0.88);

        float distFromCenter = length(vWorldPos.xz);
        float islandShadow = mix(0.76, 1.0, smoothstep(55.0, 195.0, distFromCenter));
        col *= islandShadow;

        float edgeFade = 1.0 - smoothstep(430.0, 870.0, distFromCenter);
        float alpha = (0.44 + cloud * 0.44) * edgeFade;

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.y = -98;
  floorMesh.renderOrder = -2;
  group.add(floorMesh);

  // 2) GPU-billboarded multi-deck cloud puff ring drifting strictly along WIND_DIR
  const rng = mulberry32(84501);
  const puffs = [];

  // Deck A: Pillowy sunlit cumulus BELOW the island (y = -68 to -96)
  for (let i = 0; i < 200; i++) {
    const angle = rng() * Math.PI * 2;
    const isInner = i < 68;
    const r = isInner ? Math.sqrt(rng()) * 165 : 152 + Math.pow(rng(), 0.75) * 320;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const y = isInner ? -76 - rng() * 20 : -68 - rng() * 28;
    const scale = isInner ? 58 + rng() * 52 : 66 + rng() * 88;
    puffs.push({ x, y, z, scale, phase: rng() * Math.PI * 2, rot: rng() * Math.PI * 2, speed: 0.4 + rng() * 0.6, layer: 0.0 });
  }

  // Deck B: Hugging wispy mist skirt strictly OUTSIDE r >= 158 (y = -38 to -68)
  for (let i = 0; i < 62; i++) {
    const angle = (i / 62) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    const r = 158 + rng() * 72;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const y = -38 - rng() * 30;
    const scale = 36 + rng() * 44;
    puffs.push({ x, y, z, scale, phase: rng() * Math.PI * 2, rot: rng() * Math.PI * 2, speed: 0.6 + rng() * 0.8, layer: 1.0 });
  }

  // Deck C: Gentle high wisps strictly OUTSIDE r >= 235 so blue sky shines unimpeded around island
  for (let i = 0; i < 40; i++) {
    const angle = rng() * Math.PI * 2;
    const r = 235 + rng() * 190;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const y = 14 + rng() * 18;
    const scale = 40 + rng() * 54;
    puffs.push({ x, y, z, scale, phase: rng() * Math.PI * 2, rot: rng() * Math.PI * 2, speed: 0.85 + rng() * 0.65, layer: 2.0 });
  }

  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseQuad.index;
  instGeo.attributes.position = baseQuad.attributes.position;
  instGeo.attributes.uv = baseQuad.attributes.uv;

  const count = puffs.length;
  const aOffset = new Float32Array(count * 3);
  const aParams = new Float32Array(count * 4);
  const aLayer = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const p = puffs[i];
    aOffset[i * 3 + 0] = p.x;
    aOffset[i * 3 + 1] = p.y;
    aOffset[i * 3 + 2] = p.z;
    aParams[i * 4 + 0] = p.scale;
    aParams[i * 4 + 1] = p.rot;
    aParams[i * 4 + 2] = p.phase;
    aParams[i * 4 + 3] = p.speed;
    aLayer[i] = p.layer;
  }

  instGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(aOffset, 3));
  instGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(aParams, 4));
  instGeo.setAttribute('aLayer', new THREE.InstancedBufferAttribute(aLayer, 1));
  instGeo.instanceCount = count;

  const puffUniforms = {
    uTime: { value: 0 },
    uMap: { value: sprite },
    uSunDir: { value: dir },
    uWindDir: { value: wDir.clone() },
  };

  const puffMat = new THREE.ShaderMaterial({
    name: 'CloudBillowsInstanced',
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: puffUniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec4 aParams;
      attribute float aLayer;

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uWindDir;

      varying vec2 vUv;
      varying float vSunFacing;
      varying float vTopRim;
      varying float vAlpha;
      varying float vDist;

      void main() {
        vUv = uv;
        float scale = aParams.x;
        float baseRot = aParams.y;
        float phase = aParams.z;
        float speed = aParams.w;

        // Advect coherently along unified WIND_DIR with smooth bounded cycle
        vec3 center = aOffset;
        float drift = (fract(uTime * 0.015 * speed + phase * 0.159) - 0.5) * 18.0;
        center.xz += uWindDir.xz * drift;
        center.y += sin(uTime * 0.22 * speed + phase) * 1.05;

        float r = baseRot + uTime * 0.005 * speed;
        float cr = cos(r);
        float sr = sin(r);
        vec2 local = position.xy;
        vec2 aspect = aLayer > 1.5 ? vec2(1.78, 0.70) : vec2(1.54, 0.80);
        vec2 rotLocal = vec2(local.x * cr - local.y * sr, local.x * sr + local.y * cr) * scale * aspect;

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 worldPos = center + camRight * rotLocal.x + camUp * rotLocal.y;

        vec3 nDir = normalize(vec3(center.x, 22.0, center.z));
        vSunFacing = clamp(dot(nDir, uSunDir) * 0.50 + 0.55 + local.y * 0.42, 0.0, 1.0);
        vTopRim = smoothstep(-0.08, 0.48, local.y);
        vAlpha = aLayer < 0.5 ? 0.52 : (aLayer < 1.5 ? 0.34 : 0.24);
        vDist = length(center.xz);

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vSunFacing;
      varying float vTopRim;
      varying float vAlpha;
      varying float vDist;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float a = tex.a * vAlpha;
        if (a < 0.01) discard;

        // Sunny pure blue-sky cumulus clouds: cool azure-grey underside -> bright sunlit ivory tops
        vec3 bellyCol = vec3(0.54, 0.64, 0.80);
        vec3 midCol = vec3(0.86, 0.90, 0.95);
        vec3 warmRim = vec3(1.00, 0.97, 0.91);
        vec3 col = mix(bellyCol, midCol, smoothstep(0.14, 0.68, vSunFacing));
        col = mix(col, warmRim, smoothstep(0.48, 0.98, vSunFacing * 0.62 + vTopRim * 0.50) * 0.80);

        float edge = 1.0 - smoothstep(330.0, 500.0, vDist);
        gl_FragColor = vec4(col, a * mix(0.64, 1.0, edge));
      }
    `,
  });

  const puffMesh = new THREE.Mesh(instGeo, puffMat);
  puffMesh.frustumCulled = false;
  puffMesh.renderOrder = -1;
  group.add(puffMesh);

  return {
    group,
    update(time) {
      floorUniforms.uTime.value = time;
      puffUniforms.uTime.value = time;
    },
    setVisible(v) {
      group.visible = v;
    },
    setSunDir(newDir) {
      const n = newDir.clone().normalize();
      floorUniforms.uSunDir.value.copy(n);
      puffUniforms.uSunDir.value.copy(n);
    },
  };
}

/**
 * Animated canal/river water shader with crisp cerulean-teal depth tint,
 * boosted dual-octave ripple normals, controlled Fresnel sky reflection, and sun glints.
 */
export function createWaterMaterial(sunDir = DEFAULT_SUN_DIR) {
  const dir = sunDir.clone().normalize();
  return new THREE.ShaderMaterial({
    name: 'AoTCanalWater',
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: dir },
      uShallowColor: { value: new THREE.Color('#2089a8') },
      uDeepColor: { value: new THREE.Color('#0c4f70') },
      uSkyColor: { value: new THREE.Color('#7eb8e8') },
      uSunColor: { value: new THREE.Color('#fff1cc') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSkyColor;
      uniform vec3 uSunColor;

      varying vec3 vWorldPos;
      varying vec2 vUv;

      float rippleHeight(vec2 p, float t) {
        vec2 p1 = mat2(0.86, -0.50, 0.50, 0.86) * (p * 0.72) + vec2(t * 0.85, -t * 0.52);
        vec2 p2 = mat2(0.54, 0.84, -0.84, 0.54) * (p * 1.38) + vec2(-t * 0.68, t * 1.12);
        vec2 p3 = p * 2.45 + vec2(t * 0.35, t * 0.95);
        return (sin(p1.x) * cos(p1.y) * 0.50 +
                sin(p2.x + cos(p2.y * 1.3)) * 0.32 +
                sin(p3.x - p3.y) * 0.18);
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float eps = 0.08;
        float hC = rippleHeight(p, uTime);
        float hX = rippleHeight(p + vec2(eps, 0.0), uTime);
        float hZ = rippleHeight(p + vec2(0.0, eps), uTime);
        vec3 N = normalize(vec3((hC - hX) * 1.62, 1.0, (hC - hZ) * 1.62));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);

        float depthNoise = 0.5 + 0.5 * sin(p.x * 0.18 + p.y * 0.13 + hC * 0.8);
        vec3 waterCol = mix(uDeepColor, uShallowColor, 0.28 + 0.48 * depthNoise);

        waterCol = mix(waterCol, uSkyColor, clamp(fresnel * 0.46 + 0.06, 0.0, 0.55));

        vec3 H = normalize(uSunDir + V);
        float specTight = pow(max(dot(N, H), 0.0), 115.0) * 1.05;
        float specBroad = pow(max(dot(N, H), 0.0), 22.0) * 0.20;
        waterCol += uSunColor * (specTight + specBroad);

        float foam = smoothstep(0.62, 0.94, hC) * 0.18;
        waterCol = mix(waterCol, vec3(0.88, 0.96, 1.0), foam);

        gl_FragColor = vec4(waterCol, 0.95);
      }
    `,
  });
}

/**
 * Animated cascading waterfall shader falling vertically downward (-Y) into mist.
 */
export function createWaterfallMaterial(sunDir = DEFAULT_SUN_DIR) {
  const dir = sunDir.clone().normalize();
  return new THREE.ShaderMaterial({
    name: 'AoTWaterfall',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: dir },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      float hash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 31.4);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 s1 = vec2(vUv.x * 11.0, vUv.y * 3.8 + uTime * 1.65);
        vec2 s2 = vec2(vUv.x * 23.0 + 3.1, vUv.y * 6.5 + uTime * 2.55);
        float streak1 = noise(s1);
        float streak2 = noise(s2);
        float foam = smoothstep(0.32, 0.86, streak1 * 0.65 + streak2 * 0.45);

        float topLip = smoothstep(0.84, 0.99, vUv.y);
        float bottomFade = smoothstep(0.0, 0.34, vUv.y);
        float sideFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);

        vec3 cyanWater = vec3(0.20, 0.68, 0.84);
        vec3 whiteFoam = vec3(0.95, 0.98, 1.00);
        vec3 mistWarm = vec3(0.96, 0.97, 1.00);

        float sunLit = 0.5 + 0.5 * clamp(dot(vWorldNormal, uSunDir), -0.2, 1.0);
        vec3 col = mix(cyanWater, whiteFoam, clamp(foam * 0.82 + topLip * 0.72, 0.0, 1.0));
        col = mix(mistWarm, col, smoothstep(0.08, 0.52, vUv.y));
        col *= mix(0.84, 1.12, sunLit);

        float alpha = (0.48 + foam * 0.44 + topLip * 0.22) * bottomFade * sideFade;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
      }
    `,
  });
}

/**
 * Deterministic GPU particle system aligned to unified WIND_DIR + real physics buoyancy/gravity:
 *  - Titan Steam: strong thermal +Y buoyancy + coherent WIND_DIR drift
 *  - Breach Dust: inward gate blast (-Z) + subtle WIND_DIR drift + gravity settling clamped above y=0.15
 */
export function createSteamSystem(
  anchors = [],
  breachPos = new THREE.Vector3(0, 0.8, 112.5),
  steamSprite = null,
  windDir = WIND_DIR
) {
  const group = new THREE.Group();
  group.name = 'SteamAndDustSystem';
  const sprite = steamSprite || makeFallbackSoftSprite();
  const wDir = windDir.clone().setY(0).normalize();
  const rng = mulberry32(60501);

  const safeAnchors = anchors.length > 0
    ? anchors.map((a) => new THREE.Vector3(a.x, a.y, a.z))
    : [
        new THREE.Vector3(-2.1, 9.8, 115.0),
        new THREE.Vector3(2.1, 9.8, 115.0),
        new THREE.Vector3(0.0, 10.6, 115.5),
        new THREE.Vector3(0.0, 8.2, 116.2),
        new THREE.Vector3(-2.6, 10.1, 112.6),
        new THREE.Vector3(2.6, 10.1, 112.6),
      ];

  const steamCount = 260;
  const sPos = new Float32Array(steamCount * 3);
  const sVel = new Float32Array(steamCount * 3);
  const sSeed = new Float32Array(steamCount * 4);

  for (let i = 0; i < steamCount; i++) {
    const a = safeAnchors[i % safeAnchors.length];
    sPos[i * 3 + 0] = a.x + (rng() - 0.5) * 0.85;
    sPos[i * 3 + 1] = a.y + (rng() - 0.5) * 0.55;
    sPos[i * 3 + 2] = a.z + (rng() - 0.5) * 0.75;

    // Coherent WIND_DIR drift + strong thermal +Y buoyancy
    const windSpeed = 1.6 + rng() * 2.2;
    sVel[i * 3 + 0] = wDir.x * windSpeed + (rng() - 0.5) * 0.45;
    sVel[i * 3 + 1] = 3.0 + rng() * 3.8;
    sVel[i * 3 + 2] = wDir.z * windSpeed + (rng() - 0.5) * 0.45;

    sSeed[i * 4 + 0] = rng();
    sSeed[i * 4 + 1] = 0.16 + rng() * 0.14;
    sSeed[i * 4 + 2] = 1.15 + rng() * 0.95;
    sSeed[i * 4 + 3] = 3.0 + rng() * 2.6;
  }

  const steamGeo = new THREE.BufferGeometry();
  steamGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  steamGeo.setAttribute('aVel', new THREE.BufferAttribute(sVel, 3));
  steamGeo.setAttribute('aSeed', new THREE.BufferAttribute(sSeed, 4));

  const steamUniforms = {
    uTime: { value: 0 },
    uMap: { value: sprite },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
  };

  const steamMat = new THREE.ShaderMaterial({
    name: 'TitanSteamParticles',
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: steamUniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aVel;
      attribute vec4 aSeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAge;
      varying float vRot;
      void main() {
        float phase = aSeed.x;
        float speed = aSeed.y;
        float age = fract(phase + uTime * speed);
        vAge = age;
        vRot = phase * 6.28318 + age * 1.2;

        vec3 p = position + aVel * age;
        p.x += sin(age * 4.2 + phase * 12.0) * 0.42 * age;
        p.z += cos(age * 3.6 + phase * 9.0) * 0.36 * age;
        // Accelerating hot buoyancy upward
        p.y += age * age * 1.8;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float worldSize = mix(aSeed.z, aSeed.w, pow(age, 0.72));
        gl_PointSize = clamp((worldSize * 340.0 * uPixelRatio) / max(-mv.z, 1.0), 4.0, 220.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying float vAge;
      varying float vRot;
      void main() {
        vec2 centered = gl_PointCoord - vec2(0.5);
        float c = cos(vRot);
        float s = sin(vRot);
        vec2 uv = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c) + vec2(0.5);

        vec4 tex = texture2D(uMap, uv);
        float fadeIn = smoothstep(0.0, 0.16, vAge);
        float fadeOut = 1.0 - smoothstep(0.36, 1.0, vAge);
        float alpha = tex.a * fadeIn * fadeOut * 0.21;
        if (alpha < 0.008) discard;

        vec3 hotCol = vec3(1.02, 0.96, 0.88);
        vec3 coolCol = vec3(0.86, 0.89, 0.92);
        vec3 col = mix(hotCol, coolCol, smoothstep(0.05, 0.75, vAge));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const steamPoints = new THREE.Points(steamGeo, steamMat);
  steamPoints.name = 'TitanSteam';
  steamPoints.userData.velocitySample = {
    meanVx: Number((sVel.reduce((s, v, idx) => (idx % 3 === 0 ? s + v : s), 0) / steamCount).toFixed(3)),
    meanVy: Number((sVel.reduce((s, v, idx) => (idx % 3 === 1 ? s + v : s), 0) / steamCount).toFixed(3)),
    meanVz: Number((sVel.reduce((s, v, idx) => (idx % 3 === 2 ? s + v : s), 0) / steamCount).toFixed(3)),
  };
  steamPoints.frustumCulled = false;
  steamPoints.renderOrder = 4;
  group.add(steamPoints);

  const dustCount = 110;
  const dPos = new Float32Array(dustCount * 3);
  const dVel = new Float32Array(dustCount * 3);
  const dSeed = new Float32Array(dustCount * 4);
  const bPos = new THREE.Vector3(breachPos.x, breachPos.y, breachPos.z);

  for (let i = 0; i < dustCount; i++) {
    dPos[i * 3 + 0] = bPos.x + (rng() - 0.5) * 3.6;
    dPos[i * 3 + 1] = bPos.y + rng() * 1.4;
    dPos[i * 3 + 2] = bPos.z - rng() * 2.0;

    // Inward gate kick blast (-Z) + light unified WIND_DIR advection + settling
    const windAdv = 0.7 + rng() * 0.85;
    dVel[i * 3 + 0] = wDir.x * windAdv + (rng() - 0.5) * 1.4;
    dVel[i * 3 + 1] = 1.9 + rng() * 2.0;
    dVel[i * 3 + 2] = -3.4 - rng() * 5.2 + wDir.z * windAdv;

    dSeed[i * 4 + 0] = rng();
    dSeed[i * 4 + 1] = 0.11 + rng() * 0.10;
    dSeed[i * 4 + 2] = 1.4 + rng() * 1.2;
    dSeed[i * 4 + 3] = 3.9 + rng() * 2.7;
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  dustGeo.setAttribute('aVel', new THREE.BufferAttribute(dVel, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dSeed, 4));

  const dustUniforms = {
    uTime: { value: 0 },
    uMap: { value: sprite },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
  };

  const dustMat = new THREE.ShaderMaterial({
    name: 'BreachDustPlume',
    transparent: true,
    depthWrite: false,
    uniforms: dustUniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aVel;
      attribute vec4 aSeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAge;
      varying float vRot;
      void main() {
        float phase = aSeed.x;
        float speed = aSeed.y;
        float age = fract(phase + uTime * speed);
        vAge = age;
        vRot = phase * 6.28318 - age * 0.8;

        // Parabolic gravity settling clamped safely above ground (y >= 0.35)
        vec3 p = position + aVel * age;
        p.y = max(0.35, position.y + aVel.y * age - 2.6 * age * age);

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float worldSize = mix(aSeed.z, aSeed.w, pow(age, 0.8));
        gl_PointSize = clamp((worldSize * 320.0 * uPixelRatio) / max(-mv.z, 1.0), 4.0, 210.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying float vAge;
      varying float vRot;
      void main() {
        vec2 centered = gl_PointCoord - vec2(0.5);
        float c = cos(vRot);
        float s = sin(vRot);
        vec2 uv = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c) + vec2(0.5);
        vec4 tex = texture2D(uMap, uv);
        float fadeIn = smoothstep(0.0, 0.18, vAge);
        float fadeOut = 1.0 - smoothstep(0.40, 1.0, vAge);
        float alpha = tex.a * fadeIn * fadeOut * 0.16;
        if (alpha < 0.008) discard;
        vec3 col = mix(vec3(0.84, 0.78, 0.66), vec3(0.76, 0.73, 0.68), vAge);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.name = 'BreachDust';
  dustPoints.userData.velocitySample = {
    meanVx: Number((dVel.reduce((s, v, idx) => (idx % 3 === 0 ? s + v : s), 0) / dustCount).toFixed(3)),
    meanVy: Number((dVel.reduce((s, v, idx) => (idx % 3 === 1 ? s + v : s), 0) / dustCount).toFixed(3)),
    meanVz: Number((dVel.reduce((s, v, idx) => (idx % 3 === 2 ? s + v : s), 0) / dustCount).toFixed(3)),
  };
  dustPoints.frustumCulled = false;
  dustPoints.renderOrder = 3;
  group.add(dustPoints);

  const anchorOffsets = [];
  for (let i = 0; i < steamCount; i++) {
    anchorOffsets.push([
      (rng() - 0.5) * 0.85,
      (rng() - 0.5) * 0.55,
      (rng() - 0.5) * 0.75,
    ]);
  }

  return {
    group,
    steamVelocity: steamPoints.userData.velocitySample,
    dustVelocity: dustPoints.userData.velocitySample,
    update(time) {
      steamUniforms.uTime.value = time;
      dustUniforms.uTime.value = time;
    },
    updateAnchors(nextAnchors) {
      if (!Array.isArray(nextAnchors) || nextAnchors.length === 0) return;
      const posAttr = steamGeo.getAttribute('position');
      const arr = posAttr.array;
      const n = nextAnchors.length;
      for (let i = 0; i < steamCount; i++) {
        const a = nextAnchors[i % n];
        const off = anchorOffsets[i];
        arr[i * 3 + 0] = a.x + off[0];
        arr[i * 3 + 1] = a.y + off[1];
        arr[i * 3 + 2] = a.z + off[2];
      }
      posAttr.needsUpdate = true;
    },
    setPixelRatio(pr) {
      const clamped = Math.min(pr || 1, 2);
      steamUniforms.uPixelRatio.value = clamped;
      dustUniforms.uPixelRatio.value = clamped;
    },
    setVisible(v) {
      group.visible = v;
    },
  };
}

/**
 * Subtle additive volumetric god-ray shafts aligned mathematically to the real HDRI sunDir.
 */
export function createGodRays(sunDir = DEFAULT_SUN_DIR) {
  const group = new THREE.Group();
  group.name = 'GodRays';
  const dir = sunDir.clone().normalize();
  const uniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color('#fff0cf') },
  };

  const mat = new THREE.ShaderMaterial({
    name: 'VolumetricGodRay',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float across = sin(vUv.x * 3.14159265);
        across = pow(max(across, 0.0), 2.2);
        float along = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.58, vUv.y);
        float shimmer = 0.85 + 0.15 * sin(uTime * 0.45 + vUv.x * 6.0);
        float alpha = across * along * shimmer * 0.026;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });

  const configs = [
    { pos: [-48, 44, -22], w: 46, h: 175 },
    { pos: [-14, 48, 56], w: 38, h: 165 },
    { pos: [-78, 36, 18], w: 50, h: 180 },
    { pos: [22, 50, 24], w: 42, h: 170 },
  ];

  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion().setFromUnitVectors(up, dir);

  configs.forEach((cfg, idx) => {
    const geo = new THREE.PlaneGeometry(cfg.w, cfg.h);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
    mesh.quaternion.copy(quat);
    mesh.rotateY(idx * 0.48 + 0.25);
    mesh.renderOrder = 5;
    group.add(mesh);
  });

  return {
    group,
    update(time) {
      uniforms.uTime.value = time;
    },
    setVisible(v) {
      group.visible = v;
    },
  };
}

/**
 * Ultra-subtle final display-space film contrast, saturation lift & soft corner vignette.
 */
export const FilmGradeShader = {
  name: 'AoTFilmGradeShader',
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.14 },
    uContrast: { value: 1.035 },
    uSaturation: { value: 1.07 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uContrast;
    uniform float uSaturation;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;
      col = (col - 0.5) * uContrast + 0.5;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      vec2 d = (vUv - 0.5) * 2.0;
      float vig = smoothstep(0.64, 1.48, length(d));
      col *= (1.0 - vig * uVignette);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), tex.a);
    }
  `,
};
