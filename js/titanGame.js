import * as THREE from 'three';
import { CONFIG, getTerrainHeight } from './config.js';

const GRAVITY = -26.0;
const MAX_DEBRIS = 520;
const MAX_BURST_PARTICLES = 180;
const TITAN_FOOT_RADIUS = 2.55;
const SAFE_MAIN_R = CONFIG.R_ISLAND - 6.0; // 120.0
const SAFE_SHIG_R = 21.5;

const KIND_COLOR_MAP = {
  wall: 0xc2b8a8,
  merlon: 0xc8beae,
  buttress: 0xb9afa0,
  tower: 0xb8ad9c,
  palace: 0xd0c6b4,
  house: 0xd6cdb8,
  roof: 0xc45e3c,
  tree: 0x2f532c,
  boulder: 0x857f74,
  gate: 0x6f4b2f,
  rubble: 0xa69d8f,
};

/**
 * Pure Web Audio synthesized Titanic SFX (zero external audio files).
 */
class TitanicAudio {
  constructor() {
    this.ctx = null;
    this.noiseBuf = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        const len = this.ctx.sampleRate * 1.5;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          last = (last + 0.08 * w) / 1.08;
          data[i] = w * 0.65 + last * 0.8;
        }
      } catch {
        this.ctx = null;
        return;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(m) {
    this.muted = Boolean(m);
  }

  playFootstep(sprint = false) {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const gainVal = sprint ? 0.24 : 0.16;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(sprint ? 54 : 44, t);
    osc.frequency.exponentialRampToValueAtTime(19, t + 0.28);
    g.gain.setValueAtTime(gainVal, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.36);

    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(160, t);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(gainVal * 0.6, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    n.connect(f);
    f.connect(ng);
    ng.connect(this.ctx.destination);
    n.start(t);
    n.stop(t + 0.26);
  }

  playPunch() {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(24, t + 0.32);
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.4);

    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(520, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 0.30);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.22, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    n.connect(f);
    f.connect(ng);
    ng.connect(this.ctx.destination);
    n.start(t);
    n.stop(t + 0.34);
  }

  playKick() {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(76, t);
    osc.frequency.exponentialRampToValueAtTime(18, t + 0.48);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(240, t);
    g.gain.setValueAtTime(0.30, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.55);

    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.28, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.46);
    n.connect(ng);
    ng.connect(this.ctx.destination);
    n.start(t);
    n.stop(t + 0.48);
  }

  playWallBreak() {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(980, t);
    f.frequency.exponentialRampToValueAtTime(140, t + 0.72);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.36, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.78);
    n.connect(f);
    f.connect(ng);
    ng.connect(this.ctx.destination);
    n.start(t);
    n.stop(t + 0.8);
  }

  playSteamBlast() {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600, t);
    bp.frequency.exponentialRampToValueAtTime(420, t + 1.05);
    bp.Q.value = 0.75;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.01, t);
    ng.gain.linearRampToValueAtTime(0.34, t + 0.08);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 1.15);
    n.connect(bp);
    bp.connect(ng);
    ng.connect(this.ctx.destination);
    n.start(t);
    n.stop(t + 1.18);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(68, t);
    osc.frequency.exponentialRampToValueAtTime(22, t + 0.9);
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.98);
  }

  playCliffRumble() {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(34, t);
    osc.frequency.linearRampToValueAtTime(28, t + 0.14);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.18);
  }
}

/**
 * Clamp (x, z) inside the union of main island disk (R=120) and Shiganshina south apron (R=21.5 @ z=96).
 * Impossible to jump or fall off the floating Sky Island!
 */
export function clampToSkyIsland(x, z) {
  const rMain = Math.hypot(x, z);
  const shigDz = z - CONFIG.SHIG_CENTER_Z;
  const rShig = Math.hypot(x, shigDz);

  if (rMain <= SAFE_MAIN_R || rShig <= SAFE_SHIG_R) {
    return { x, z, clamped: false, rMain, rShig };
  }

  // Project onto whichever safe perimeter is closest so Titan slides smoothly around corners
  const overMain = rMain - SAFE_MAIN_R;
  const overShig = rShig - SAFE_SHIG_R;
  if (overShig < overMain) {
    const s = SAFE_SHIG_R / Math.max(rShig, 1e-5);
    const cx = x * s;
    const cz = CONFIG.SHIG_CENTER_Z + shigDz * s;
    return { x: cx, z: cz, clamped: true, rMain: Math.hypot(cx, cz), rShig: SAFE_SHIG_R };
  }
  const s = SAFE_MAIN_R / Math.max(rMain, 1e-5);
  const cx = x * s;
  const cz = z * s;
  return { x: cx, z: cz, clamped: true, rMain: SAFE_MAIN_R, rShig: Math.hypot(cx, cz - CONFIG.SHIG_CENTER_Z) };
}

/**
 * Builds the playable Colossal Titan controller + real rigid-body debris physics + shockwaves.
 */
export function createTitanGame({
  scene,
  camera,
  controls,
  domElement,
  world,
  titan,
  steamSystem,
  textures,
  onHudUpdate,
  onPresetRequest,
  onModeChanged,
}) {
  const audio = new TitanicAudio();
  const group = new THREE.Group();
  group.name = 'TitanGameFX';
  scene.add(group);

  // --- 1) InstancedMesh Rigid-Body Debris Pool (max 520 live chunks!) ---
  const debrisGeo = new THREE.DodecahedronGeometry(0.55, 0);
  // Subtle deterministic vertex chisel so chunks look like angular broken masonry/rock
  const dPosAttr = debrisGeo.attributes.position;
  for (let i = 0; i < dPosAttr.count; i++) {
    const vx = dPosAttr.getX(i);
    const vy = dPosAttr.getY(i);
    const vz = dPosAttr.getZ(i);
    const f = 0.84 + 0.28 * Math.abs(Math.sin(vx * 7.1 + vy * 11.3 + vz * 5.7));
    dPosAttr.setXYZ(i, vx * f, vy * (f * 0.86), vz * f);
  }
  debrisGeo.computeVertexNormals();

  const debrisMat = new THREE.MeshStandardMaterial({
    name: 'DestructionDebrisMat',
    roughness: 0.86,
    metalness: 0.05,
    flatShading: true,
    map: textures?.cliffMap || null,
    bumpMap: textures?.cliffBump || null,
    bumpScale: 0.08,
  });

  const debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
  debrisMesh.name = 'RigidBodyDebrisPool';
  debrisMesh.castShadow = true;
  debrisMesh.receiveShadow = true;
  debrisMesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  const debrisSlots = [];
  for (let i = 0; i < MAX_DEBRIS; i++) {
    debrisMesh.setMatrixAt(i, zeroMat);
    debrisMesh.setColorAt(i, new THREE.Color(0xc2b8a8));
    debrisSlots.push({
      active: false,
      settled: false,
      x: 0, y: -10, z: 0,
      vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0,
      avx: 0, avy: 0, avz: 0,
      sx: 1, sy: 1, sz: 1,
      halfH: 0.3,
      bounces: 0,
      age: 0,
    });
  }
  debrisMesh.instanceMatrix.needsUpdate = true;
  if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
  group.add(debrisMesh);

  let debrisCursor = 0;
  let totalDebrisSpawned = 0;

  // --- 2) Steam Blast Shockwave Dome & Expanding Ground Ring ---
  const shockRingGeo = new THREE.RingGeometry(0.76, 1.0, 48);
  shockRingGeo.rotateX(-Math.PI / 2);
  const shockRingMat = new THREE.MeshBasicMaterial({
    color: 0xfff3dc,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const shockRing = new THREE.Mesh(shockRingGeo, shockRingMat);
  shockRing.name = 'SteamShockRing';
  shockRing.visible = false;
  group.add(shockRing);

  const shockDomeGeo = new THREE.SphereGeometry(1, 32, 18, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const shockDomeMat = new THREE.MeshBasicMaterial({
    color: 0xfff6e6,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const shockDome = new THREE.Mesh(shockDomeGeo, shockDomeMat);
  shockDome.name = 'SteamShockDome';
  shockDome.visible = false;
  group.add(shockDome);

  let shockActive = false;
  let shockAge = 0;
  const shockDuration = 1.15;
  const shockOrigin = new THREE.Vector3();
  let shockRadiusDone = 0;

  // --- 3) Impact / Footstep Dust Burst Pool ---
  const burstPos = new Float32Array(MAX_BURST_PARTICLES * 3);
  const burstSizes = new Float32Array(MAX_BURST_PARTICLES);
  const burstAlphas = new Float32Array(MAX_BURST_PARTICLES);
  const burstData = [];
  for (let i = 0; i < MAX_BURST_PARTICLES; i++) {
    burstPos[i * 3 + 1] = -999;
    burstData.push({
      active: false,
      x: 0, y: -999, z: 0,
      vx: 0, vy: 0, vz: 0,
      size: 2.0,
      endSize: 6.0,
      age: 0,
      life: 1.4,
    });
  }
  const burstGeo = new THREE.BufferGeometry();
  burstGeo.setAttribute('position', new THREE.BufferAttribute(burstPos, 3));
  burstGeo.setAttribute('aSize', new THREE.BufferAttribute(burstSizes, 1));
  burstGeo.setAttribute('aAlpha', new THREE.BufferAttribute(burstAlphas, 1));

  const burstUniforms = {
    uMap: { value: textures?.steamSprite || null },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
  };
  const burstMat = new THREE.ShaderMaterial({
    name: 'ImpactDustBursts',
    transparent: true,
    depthWrite: false,
    uniforms: burstUniforms,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        vAlpha = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp((aSize * 320.0 * uPixelRatio) / max(-mv.z, 1.0), 0.0, 220.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying float vAlpha;
      void main() {
        if (vAlpha <= 0.006) discard;
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float a = tex.a * vAlpha;
        if (a <= 0.006) discard;
        gl_FragColor = vec4(vec3(0.90, 0.86, 0.78), a);
      }
    `,
  });
  const burstPoints = new THREE.Points(burstGeo, burstMat);
  burstPoints.name = 'ImpactDustBurstPoints';
  burstPoints.frustumCulled = false;
  burstPoints.renderOrder = 4;
  group.add(burstPoints);
  let burstCursor = 0;

  // --- 4) Playable State ---
  let mode = 'titan'; // 'titan' (default!) | 'freefly'
  let pov = '3rd';    // '3rd' | '1st'
  let titanPos = new THREE.Vector3(CONFIG.TITAN_POS.x, 0, CONFIG.TITAN_POS.z);
  let titanYaw = 0.0; // 0 = facing -Z (North, straight into Shiganshina!)
  let currentAction = 'grip';
  let actionPhase = 0;
  let actionProgress = 0;
  let actionTriggeredHit = false;
  let punchSide = 'right';
  let walkCycle = 0;
  let lastFootStepSide = 0;
  let isSprinting = false;
  let atCliffEdge = false;
  let cliffWarnTimer = 0;
  let cliffRumbleCooldown = 0;
  let steamFollowTimer = 0;
  let shakeTrauma = 0;
  let gameTime = 0;

  // Chase camera spherical orbit relative to Titan
  let camYawOffset = -0.24;
  let camPitch = 0.30;
  let camDist = 26.5;
  let fpYawOffset = 0.0;
  let fpPitch = -0.06;

  // Mouse drag state (distinguish quick Left-Click punch vs Drag orbit!)
  let pointerDown = false;
  let pointerBtn = 0;
  let pointerStartX = 0;
  let pointerStartY = 0;
  let pointerLastX = 0;
  let pointerLastY = 0;
  let pointerDragged = false;

  const destroyedCounts = {
    total: 0,
    wall: 0,
    house: 0,
    tree: 0,
    tower: 0,
    other: 0,
  };

  const keys = new Set();
  const fwdVec = new THREE.Vector3();
  const launchVec = new THREE.Vector3();
  const camTargetSmooth = new THREE.Vector3(0, 6.2, 113.0);
  const camPosGoal = new THREE.Vector3();
  const camTargetGoal = new THREE.Vector3();
  const shakeVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();

  // --- Spawn Helpers ---
  function spawnDustBurst(x, y, z, count, speed = 6.5, baseSize = 1.6, endSize = 5.4, life = 1.3) {
    for (let i = 0; i < count; i++) {
      const slot = burstData[burstCursor];
      burstCursor = (burstCursor + 1) % MAX_BURST_PARTICLES;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 1.4;
      const spd = speed * (0.45 + Math.random() * 0.85);
      slot.active = true;
      slot.x = x + Math.cos(a) * r;
      slot.y = Math.max(getTerrainHeight(x, z) + 0.4, y + Math.random() * 0.8);
      slot.z = z + Math.sin(a) * r;
      slot.vx = Math.cos(a) * spd;
      slot.vy = 1.8 + Math.random() * (speed * 0.65);
      slot.vz = Math.sin(a) * spd;
      slot.size = baseSize * (0.8 + Math.random() * 0.45);
      slot.endSize = endSize * (0.75 + Math.random() * 0.55);
      slot.age = 0;
      slot.life = life * (0.75 + Math.random() * 0.45);
    }
  }

  function spawnDebrisItem(x, y, z, colorHex, size, dirX, dirY, dirZ, speed) {
    const slot = debrisSlots[debrisCursor];
    debrisCursor = (debrisCursor + 1) % MAX_DEBRIS;
    totalDebrisSpawned++;

    const clampedSize = THREE.MathUtils.clamp(size || 0.9, 0.38, 1.95);
    const sx = clampedSize * (0.75 + Math.random() * 0.55);
    const sy = clampedSize * (0.60 + Math.random() * 0.48);
    const sz = clampedSize * (0.75 + Math.random() * 0.55);
    const halfH = Math.max(sx, sy, sz) * 0.42;

    slot.active = true;
    slot.settled = false;
    slot.x = x + (Math.random() - 0.5) * 0.9;
    slot.y = Math.max(getTerrainHeight(x, z) + halfH + 0.25, y);
    slot.z = z + (Math.random() - 0.5) * 0.9;

    const spd = speed * (0.62 + Math.random() * 0.78);
    slot.vx = dirX * spd + (Math.random() - 0.5) * 7.5;
    slot.vy = Math.max(4.5, dirY * spd + 5.5 + Math.random() * 8.5);
    slot.vz = dirZ * spd + (Math.random() - 0.5) * 7.5;

    slot.rx = Math.random() * Math.PI * 2;
    slot.ry = Math.random() * Math.PI * 2;
    slot.rz = Math.random() * Math.PI * 2;
    slot.avx = (Math.random() - 0.5) * 9.5;
    slot.avy = (Math.random() - 0.5) * 9.5;
    slot.avz = (Math.random() - 0.5) * 9.5;
    slot.sx = sx;
    slot.sy = sy;
    slot.sz = sz;
    slot.halfH = halfH;
    slot.bounces = 0;
    slot.age = 0;

    tmpColor.set(colorHex != null ? colorHex : 0xbcb2a2);
    debrisMesh.setColorAt(debrisCursor === 0 ? MAX_DEBRIS - 1 : debrisCursor - 1, tmpColor);
    if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
  }

  function recordDestroyed(type) {
    destroyedCounts.total++;
    if (type === 'wall' || type === 'merlon' || type === 'buttress') destroyedCounts.wall++;
    else if (type === 'house') destroyedCounts.house++;
    else if (type === 'tree') destroyedCounts.tree++;
    else if (type === 'tower' || type === 'palace') destroyedCounts.tower++;
    else destroyedCounts.other++;
  }

  function destroyInRadius(cx, cy, cz, radius, pushDir, launchSpeed, filterFn = null) {
    if (!world || typeof world.queryDestructiblesInSphere !== 'function') return 0;
    const targets = world.queryDestructiblesInSphere(cx, cy, cz, radius);
    let hitCount = 0;
    let wallBroke = false;

    for (const entry of targets) {
      if (!entry || !entry.intact) continue;
      if (filterFn && !filterFn(entry)) continue;

      const debrisList = world.destroyItem(entry) || [];
      hitCount++;
      recordDestroyed(entry.type);
      if (entry.type === 'wall' || entry.isWallSeg) wallBroke = true;

      // Launch direction: mix impact pushDir + radial outward from blast center
      let dx = entry.x - cx;
      let dz = entry.z - cz;
      const dLen = Math.hypot(dx, dz);
      if (dLen > 0.05) {
        dx /= dLen;
        dz /= dLen;
      } else {
        dx = pushDir.x;
        dz = pushDir.z;
      }
      launchVec.set(
        dx * 0.45 + pushDir.x * 0.55,
        0.52,
        dz * 0.45 + pushDir.z * 0.55
      ).normalize();

      const maxChunks = entry.type === 'wall' ? 14 : (entry.type === 'tower' || entry.type === 'palace' ? 12 : (entry.type === 'house' ? 5 : 3));
      if (debrisList.length > 0) {
        const cap = Math.min(debrisList.length, maxChunks);
        for (let i = 0; i < cap; i++) {
          const d = debrisList[i];
          const col = d.color != null ? d.color : (KIND_COLOR_MAP[d.kind || entry.type] || 0xbcb2a2);
          spawnDebrisItem(d.x, d.y, d.z, col, d.size || 0.95, launchVec.x, launchVec.y, launchVec.z, launchSpeed);
        }
      } else {
        spawnDebrisItem(
          entry.x,
          Math.max(entry.y, 1.2),
          entry.z,
          entry.color || KIND_COLOR_MAP[entry.type] || 0xbcb2a2,
          entry.type === 'wall' ? 1.55 : 0.9,
          launchVec.x,
          launchVec.y,
          launchVec.z,
          launchSpeed
        );
      }
    }

    if (wallBroke) {
      audio.playWallBreak();
      shakeTrauma = Math.min(1.0, shakeTrauma + 0.65);
      spawnDustBurst(cx, Math.max(cy * 0.5, 2.0), cz, 24, 11.0, 2.4, 8.6, 1.8);
    } else if (hitCount > 0) {
      shakeTrauma = Math.min(1.0, shakeTrauma + 0.25);
      spawnDustBurst(cx, 1.6, cz, 12, 7.5, 1.7, 5.8, 1.3);
    }

    return hitCount;
  }

  function applyTitanTransform() {
    titan.group.position.set(titanPos.x, titanPos.y, titanPos.z);
    titan.group.rotation.set(0, titanYaw, 0);
    titan.group.updateMatrixWorld(true);
  }

  function getTitanForward() {
    return new THREE.Vector3(-Math.sin(titanYaw), 0, -Math.cos(titanYaw)).normalize();
  }

  // --- Trigger Attacks ---
  function triggerAction(name) {
    audio.unlock();
    const act = String(name || '').toLowerCase();
    if (act === 'punch' || act === 'attack') {
      punchSide = punchSide === 'right' ? 'left' : 'right';
      currentAction = 'punch';
      actionProgress = 0;
      actionTriggeredHit = false;
      audio.playPunch();
      if (typeof titan.setAction === 'function') {
        titan.setAction('punch', 0, { hand: punchSide });
      }
      return true;
    }
    if (act === 'kick') {
      currentAction = 'kick';
      actionProgress = 0;
      actionTriggeredHit = false;
      audio.playKick();
      if (typeof titan.setAction === 'function') {
        titan.setAction('kick', 0);
      }
      return true;
    }
    if (act === 'steam' || act === 'blast') {
      currentAction = 'steam';
      actionProgress = 0;
      actionTriggeredHit = false;
      shockActive = true;
      shockAge = 0;
      shockRadiusDone = 0;
      shockOrigin.set(titanPos.x, titanPos.y + 4.8, titanPos.z);
      shockRing.position.set(titanPos.x, titanPos.y + 0.55, titanPos.z);
      shockRing.visible = true;
      shockDome.position.copy(shockOrigin);
      shockDome.visible = true;
      shakeTrauma = Math.min(1.0, shakeTrauma + 0.85);
      audio.playSteamBlast();
      spawnDustBurst(titanPos.x, titanPos.y + 3.2, titanPos.z, 34, 15.0, 2.8, 10.5, 1.9);
      if (typeof titan.setAction === 'function') {
        titan.setAction('steam', 0);
      }
      return true;
    }
    return false;
  }

  // --- Move Titan Deterministically ---
  function moveTitan(moveFwd, turnInput, dt, sprint = false) {
    const clampedDt = Math.min(Math.max(dt, 0), 0.08);
    isSprinting = Boolean(sprint) && Math.abs(moveFwd) > 0.01;

    if (Math.abs(turnInput) > 0.01) {
      titanYaw += turnInput * (sprint ? 2.15 : 1.75) * clampedDt;
    }

    const fwd = getTitanForward();
    if (Math.abs(moveFwd) > 0.01) {
      const speed = (sprint ? 24.5 : 13.0) * (moveFwd < 0 ? 0.65 : 1.0);
      let nx = titanPos.x + fwd.x * moveFwd * speed * clampedDt;
      let nz = titanPos.z + fwd.z * moveFwd * speed * clampedDt;

      // Hard Sky-Island cliff containment (impossible to leave or fall off!)
      const clamped = clampToSkyIsland(nx, nz);
      nx = clamped.x;
      nz = clamped.z;
      if (clamped.clamped) {
        atCliffEdge = true;
        cliffWarnTimer = 1.4;
        if (cliffRumbleCooldown <= 0) {
          audio.playCliffRumble();
          shakeTrauma = Math.min(1.0, shakeTrauma + 0.14);
          spawnDustBurst(nx, getTerrainHeight(nx, nz) + 0.4, nz, 5, 3.8, 1.2, 3.6, 0.9);
          cliffRumbleCooldown = 0.55;
        }
      } else {
        atCliffEdge = false;
      }

      // Real intact wall collision check (once smashed, Titan walks right through!)
      if (world && typeof world.resolveWallCollision === 'function') {
        const res = world.resolveWallCollision(nx, nz, TITAN_FOOT_RADIUS);
        nx = res.x;
        nz = res.z;
        // Re-clamp inside island rim after wall pushback
        const reClamped = clampToSkyIsland(nx, nz);
        nx = reClamped.x;
        nz = reClamped.z;
      }

      titanPos.x = nx;
      titanPos.z = nz;
      titanPos.y = getTerrainHeight(nx, nz);

      walkCycle += clampedDt * (sprint ? 7.8 : 4.8);
      const stepSin = Math.sin(walkCycle);
      const stepSide = stepSin >= 0 ? 1 : -1;
      if (stepSide !== lastFootStepSide && Math.abs(stepSin) > 0.2) {
        lastFootStepSide = stepSide;
        audio.playFootstep(sprint);
        shakeTrauma = Math.min(1.0, shakeTrauma + (sprint ? 0.18 : 0.10));
        spawnDustBurst(titanPos.x, titanPos.y + 0.3, titanPos.z, sprint ? 7 : 4, sprint ? 6.5 : 4.2, 1.3, 4.4, 1.0);
      }

      // Passive foot crush of fragile props right under path (NOT unbroken walls!)
      destroyInRadius(
        titanPos.x + fwd.x * 1.1,
        titanPos.y + 1.5,
        titanPos.z + fwd.z * 1.1,
        2.75,
        fwd,
        sprint ? 12.0 : 8.0,
        (entry) => entry.type === 'tree' || entry.type === 'rubble' || entry.type === 'boulder' || entry.type === 'house'
      );
    }

    applyTitanTransform();
  }

  // --- Step Physics (Debris + Shockwave + Burst Dust + Action Progression) ---
  function stepPhysics(dtRaw) {
    const dt = Math.min(Math.max(dtRaw, 0), 0.05);
    gameTime += dt;
    cliffWarnTimer = Math.max(0, cliffWarnTimer - dt);
    cliffRumbleCooldown = Math.max(0, cliffRumbleCooldown - dt);
    shakeTrauma = Math.max(0, shakeTrauma - dt * 1.65);

    // 1) Action state progression
    const moveFwd = mode === 'titan'
      ? ((keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0))
      : 0;
    const turnInput = mode === 'titan'
      ? ((keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0))
      : 0;
    const sprintHeld = mode === 'titan' && (keys.has('ShiftLeft') || keys.has('ShiftRight'));

    const isAttack = currentAction === 'punch' || currentAction === 'kick' || currentAction === 'steam';

    if (isAttack) {
      const dur = currentAction === 'punch' ? 0.62 : (currentAction === 'kick' ? 0.78 : 1.15);
      actionProgress += dt / dur;
      const p = Math.min(actionProgress, 1.0);
      if (typeof titan.setAction === 'function') {
        titan.setAction(currentAction, p, { hand: punchSide });
      }
      applyTitanTransform();

      const fwd = getTitanForward();
      if (currentAction === 'punch' && !actionTriggeredHit && p >= 0.50) {
        actionTriggeredHit = true;
        const imp = typeof titan.getImpactPoint === 'function'
          ? titan.getImpactPoint('punch')
          : new THREE.Vector3(titanPos.x + fwd.x * 5.2, titanPos.y + 5.8, titanPos.z + fwd.z * 5.2);
        const h1 = destroyInRadius(imp.x, imp.y, imp.z, 7.2, fwd, 20.0);
        const h2 = destroyInRadius(titanPos.x + fwd.x * 5.6, titanPos.y + 2.5, titanPos.z + fwd.z * 5.6, 6.8, fwd, 18.0);
        spawnDustBurst(imp.x, Math.max(imp.y * 0.4, 1.4), imp.z, 18, 9.5, 2.0, 6.8, 1.4);
        shakeTrauma = Math.min(1.0, shakeTrauma + (h1 + h2 > 0 ? 0.55 : 0.25));
      } else if (currentAction === 'kick' && !actionTriggeredHit && p >= 0.48) {
        actionTriggeredHit = true;
        const imp = typeof titan.getImpactPoint === 'function'
          ? titan.getImpactPoint('kick')
          : new THREE.Vector3(titanPos.x + fwd.x * 5.4, titanPos.y + 3.2, titanPos.z + fwd.z * 5.4);
        const h1 = destroyInRadius(imp.x, 3.2, imp.z, 8.8, fwd, 27.0);
        const h2 = destroyInRadius(titanPos.x + fwd.x * 6.8, 2.8, titanPos.z + fwd.z * 6.8, 6.8, fwd, 24.0);
        spawnDustBurst(imp.x, 1.5, imp.z, 26, 13.0, 2.4, 8.2, 1.6);
        shakeTrauma = Math.min(1.0, shakeTrauma + (h1 + h2 > 0 ? 0.85 : 0.40));
      }

      if (actionProgress >= 1.0) {
        currentAction = 'idle';
        actionProgress = 0;
      }
    } else if (mode === 'titan' && (Math.abs(moveFwd) > 0.01 || Math.abs(turnInput) > 0.01)) {
      moveTitan(moveFwd, turnInput, dt, sprintHeld);
      currentAction = sprintHeld && Math.abs(moveFwd) > 0.01 ? 'sprint' : 'walk';
      actionPhase += dt * (sprintHeld ? 1.55 : 1.0);
      if (typeof titan.setAction === 'function') {
        titan.setAction(currentAction, walkCycle * 0.16);
      }
    } else if (currentAction === 'grip') {
      if (typeof titan.setAction === 'function') {
        titan.setAction('grip', gameTime);
      }
    } else {
      currentAction = 'idle';
      if (typeof titan.setAction === 'function') {
        titan.setAction('idle', gameTime);
      }
    }

    // 2) Expanding Steam Blast shockwave & radial destruction wave
    if (shockActive) {
      shockAge += dt;
      const tNorm = Math.min(shockAge / shockDuration, 1.0);
      const easeOut = 1 - Math.pow(1 - tNorm, 2.4);
      const r = 1.5 + easeOut * 32.5;
      shockRing.scale.set(r, 1, r);
      shockRingMat.opacity = (1.0 - tNorm) * 0.72;
      shockDome.scale.setScalar(r * 0.78);
      shockDomeMat.opacity = (1.0 - tNorm) * 0.24;

      const destroyWaveR = Math.min(20.0, 2.0 + easeOut * 22.0);
      if (destroyWaveR > shockRadiusDone + 0.5) {
        shockRadiusDone = destroyWaveR;
        destroyInRadius(shockOrigin.x, 3.8, shockOrigin.z, destroyWaveR, getTitanForward(), 22.0);
      }
      if (tNorm >= 1.0) {
        shockActive = false;
        shockRing.visible = false;
        shockDome.visible = false;
      }
    }

    // 3) Rigid-body tumbling debris integration (gravity + bounce + friction + settle!)
    let dirtyDebris = false;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const s = debrisSlots[i];
      if (!s.active || s.settled) continue;

      dirtyDebris = true;
      s.age += dt;
      s.vy += GRAVITY * dt;
      const drag = Math.max(0, 1.0 - 0.12 * dt);
      s.vx *= drag;
      s.vz *= drag;

      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += s.avx * dt;
      s.ry += s.avy * dt;
      s.rz += s.avz * dt;

      const floorY = getTerrainHeight(s.x, s.z) + s.halfH;
      if (s.y <= floorY) {
        s.y = floorY;
        if (Math.abs(s.vy) > 1.85 && s.bounces < 4) {
          s.vy = -s.vy * 0.28; // bounce restitution e = 0.28
          s.vx *= 0.68;        // sliding friction
          s.vz *= 0.68;
          s.avx *= 0.62;
          s.avy *= 0.62;
          s.avz *= 0.62;
          s.bounces++;
        } else {
          s.vy = 0;
          s.vx *= 0.52;
          s.vz *= 0.52;
          s.avx *= 0.45;
          s.avy *= 0.45;
          s.avz *= 0.45;
          if (Math.hypot(s.vx, s.vz) < 0.18 && s.age > 0.35) {
            s.vx = 0;
            s.vz = 0;
            s.avx = 0;
            s.avy = 0;
            s.avz = 0;
            s.settled = true;
          }
        }
      }

      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(s.rx, s.ry, s.rz);
      dummy.scale.set(s.sx, s.sy, s.sz);
      dummy.updateMatrix();
      debrisMesh.setMatrixAt(i, dummy.matrix);
    }
    if (dirtyDebris) {
      debrisMesh.instanceMatrix.needsUpdate = true;
    }

    // 4) Dust burst particle integration
    let dirtyBurst = false;
    for (let i = 0; i < MAX_BURST_PARTICLES; i++) {
      const b = burstData[i];
      if (!b.active) continue;
      dirtyBurst = true;
      b.age += dt;
      if (b.age >= b.life) {
        b.active = false;
        burstPos[i * 3 + 1] = -999;
        burstAlphas[i] = 0;
        burstSizes[i] = 0;
        continue;
      }
      const n = b.age / b.life;
      b.vy -= 4.2 * dt;
      b.vx *= Math.max(0, 1 - 0.85 * dt);
      b.vz *= Math.max(0, 1 - 0.85 * dt);
      b.x += b.vx * dt;
      b.y = Math.max(getTerrainHeight(b.x, b.z) + 0.35, b.y + b.vy * dt);
      b.z += b.vz * dt;
      burstPos[i * 3 + 0] = b.x;
      burstPos[i * 3 + 1] = b.y;
      burstPos[i * 3 + 2] = b.z;
      burstSizes[i] = THREE.MathUtils.lerp(b.size, b.endSize, Math.pow(n, 0.72));
      burstAlphas[i] = Math.sin(Math.min(1, n * 4) * Math.PI * 0.5) * (1.0 - n) * 0.42;
    }
    if (dirtyBurst) {
      burstGeo.attributes.position.needsUpdate = true;
      burstGeo.attributes.aSize.needsUpdate = true;
      burstGeo.attributes.aAlpha.needsUpdate = true;
    }

    // 5) Keep dynamic billowing steam attached to the moving Titan!
    steamFollowTimer += dt;
    if (steamSystem && typeof steamSystem.updateAnchors === 'function' && steamFollowTimer >= 0.05) {
      steamFollowTimer = 0;
      const anchors = typeof titan.getSteamWorldAnchors === 'function'
        ? titan.getSteamWorldAnchors()
        : (titan.steamAnchors || []);
      if (anchors && anchors.length > 0) {
        steamSystem.updateAnchors(anchors);
      }
    }

    // 6) Update camera when in Titan mode
    if (mode === 'titan') {
      updateTitanCamera(dt);
    }

    // 7) Push compact HUD telemetry
    if (typeof onHudUpdate === 'function') {
      const zone = world && typeof world.getZoneName === 'function'
        ? world.getZoneName(titanPos.x, titanPos.z)
        : 'Outside Wall Maria';
      onHudUpdate({
        mode,
        pov,
        action: currentAction,
        destroyed: destroyedCounts,
        zone,
        atCliffEdge: cliffWarnTimer > 0,
        muted: audio.muted,
      });
    }
  }

  function updateTitanCamera(dt) {
    const fwd = getTitanForward();
    const shakeMag = shakeTrauma * shakeTrauma * 0.95;
    shakeVec.set(
      (Math.random() - 0.5) * 2 * shakeMag,
      (Math.random() - 0.5) * 2 * shakeMag,
      (Math.random() - 0.5) * 2 * shakeMag
    );

    if (pov === '1st') {
      const eye = typeof titan.getEyeWorldPos === 'function'
        ? titan.getEyeWorldPos()
        : new THREE.Vector3(titanPos.x + fwd.x * 0.95, titanPos.y + 11.15, titanPos.z + fwd.z * 0.95);
      const lookYaw = titanYaw + fpYawOffset;
      const lookDir = new THREE.Vector3(
        -Math.sin(lookYaw) * Math.cos(fpPitch),
        Math.sin(fpPitch),
        -Math.cos(lookYaw) * Math.cos(fpPitch)
      );
      camera.position.copy(eye).addScaledVector(shakeVec, 0.35);
      controls.target.copy(eye).addScaledVector(lookDir, 28.0);
      camera.lookAt(controls.target);
      return;
    }

    // 3rd-person dynamic chase orbit behind Colossal Titan
    const orbitYaw = titanYaw + camYawOffset;
    const cosP = Math.cos(camPitch);
    camTargetGoal.set(titanPos.x, titanPos.y + 6.4, titanPos.z).addScaledVector(fwd, 2.2);
    camPosGoal.set(
      camTargetGoal.x + Math.sin(orbitYaw) * cosP * camDist,
      Math.max(1.8, camTargetGoal.y + Math.sin(camPitch) * camDist),
      camTargetGoal.z + Math.cos(orbitYaw) * cosP * camDist
    );

    const smooth = 1 - Math.exp(-9.5 * Math.max(dt, 0.016));
    camTargetSmooth.lerp(camTargetGoal, smooth);
    camera.position.lerp(camPosGoal, smooth);
    camera.position.add(shakeVec);
    controls.target.copy(camTargetSmooth);
    camera.lookAt(controls.target);
  }

  function snapCameraImmediate() {
    if (mode !== 'titan') return;
    const fwd = getTitanForward();
    if (pov === '1st') {
      const eye = typeof titan.getEyeWorldPos === 'function'
        ? titan.getEyeWorldPos()
        : new THREE.Vector3(titanPos.x + fwd.x * 0.95, titanPos.y + 11.15, titanPos.z + fwd.z * 0.95);
      const lookYaw = titanYaw + fpYawOffset;
      const lookDir = new THREE.Vector3(
        -Math.sin(lookYaw) * Math.cos(fpPitch),
        Math.sin(fpPitch),
        -Math.cos(lookYaw) * Math.cos(fpPitch)
      );
      camera.position.copy(eye);
      controls.target.copy(eye).addScaledVector(lookDir, 28.0);
      camera.lookAt(controls.target);
    } else {
      const orbitYaw = titanYaw + camYawOffset;
      const cosP = Math.cos(camPitch);
      camTargetGoal.set(titanPos.x, titanPos.y + 6.4, titanPos.z).addScaledVector(fwd, 2.2);
      camTargetSmooth.copy(camTargetGoal);
      camera.position.set(
        camTargetGoal.x + Math.sin(orbitYaw) * cosP * camDist,
        Math.max(1.8, camTargetGoal.y + Math.sin(camPitch) * camDist),
        camTargetGoal.z + Math.cos(orbitYaw) * cosP * camDist
      );
      controls.target.copy(camTargetSmooth);
      camera.lookAt(controls.target);
    }
  }

  // --- Mode / POV / Reset ---
  function setMode(nextMode) {
    const m = String(nextMode || '').toLowerCase() === 'freefly' ? 'freefly' : 'titan';
    if (mode === m) return;
    mode = m;
    keys.clear();
    controls.enabled = mode === 'freefly';
    if (mode === 'titan') {
      controls.autoRotate = false;
      snapCameraImmediate();
    } else {
      controls.update();
    }
    if (typeof onModeChanged === 'function') onModeChanged(mode);
  }

  function setPOV(nextPov) {
    const p = String(nextPov || '').toLowerCase() === '1st' ? '1st' : '3rd';
    pov = p;
    if (mode === 'titan') snapCameraImmediate();
  }

  function togglePOV() {
    setPOV(pov === '3rd' ? '1st' : '3rd');
  }

  function reset() {
    if (world && typeof world.resetDestructibles === 'function') {
      world.resetDestructibles();
    }
    for (let i = 0; i < MAX_DEBRIS; i++) {
      debrisSlots[i].active = false;
      debrisSlots[i].settled = false;
      debrisMesh.setMatrixAt(i, zeroMat);
    }
    debrisMesh.instanceMatrix.needsUpdate = true;
    totalDebrisSpawned = 0;
    debrisCursor = 0;

    for (let i = 0; i < MAX_BURST_PARTICLES; i++) {
      burstData[i].active = false;
      burstPos[i * 3 + 1] = -999;
      burstAlphas[i] = 0;
    }
    burstGeo.attributes.position.needsUpdate = true;
    burstGeo.attributes.aAlpha.needsUpdate = true;

    shockActive = false;
    shockRing.visible = false;
    shockDome.visible = false;

    destroyedCounts.total = 0;
    destroyedCounts.wall = 0;
    destroyedCounts.house = 0;
    destroyedCounts.tree = 0;
    destroyedCounts.tower = 0;
    destroyedCounts.other = 0;

    titanPos.set(CONFIG.TITAN_POS.x, 0, CONFIG.TITAN_POS.z);
    titanYaw = 0;
    currentAction = 'grip';
    actionProgress = 0;
    walkCycle = 0;
    atCliffEdge = false;
    cliffWarnTimer = 0;
    shakeTrauma = 0;
    camYawOffset = -0.24;
    camPitch = 0.30;
    camDist = 26.5;
    fpYawOffset = 0;
    fpPitch = -0.06;

    if (typeof titan.setAction === 'function') {
      titan.setAction('grip', 0);
    }
    applyTitanTransform();
    if (steamSystem && typeof steamSystem.updateAnchors === 'function') {
      const anchors = typeof titan.getSteamWorldAnchors === 'function'
        ? titan.getSteamWorldAnchors()
        : (titan.steamAnchors || []);
      steamSystem.updateAnchors(anchors);
    }
    if (mode === 'titan') snapCameraImmediate();
  }

  // --- Event Listeners ---
  function isEditable(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  window.addEventListener('keydown', (e) => {
    if (isEditable(e.target)) return;
    audio.unlock();
    const code = e.code;

    if (code === 'KeyT' && !e.repeat) {
      setMode(mode === 'titan' ? 'freefly' : 'titan');
      return;
    }
    if (code === 'KeyM' && !e.repeat) {
      audio.setMuted(!audio.muted);
      return;
    }
    if (code === 'KeyV' && !e.repeat) {
      togglePOV();
      return;
    }
    if (code === 'KeyR' && !e.repeat) {
      if (mode === 'titan') {
        reset();
      }
      return;
    }
    if (code >= 'Digit1' && code <= 'Digit7' && !e.repeat) {
      if (mode === 'titan') setMode('freefly');
      if (typeof onPresetRequest === 'function') {
        onPresetRequest(Number(code.charAt(5)) - 1);
      }
      return;
    }

    if (mode !== 'titan') return;

    if (
      code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
      code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' ||
      code === 'ShiftLeft' || code === 'ShiftRight'
    ) {
      keys.add(code);
      if (code.startsWith('Arrow')) e.preventDefault();
      return;
    }

    if ((code === 'KeyF' || code === 'KeyJ') && !e.repeat) {
      triggerAction('punch');
      return;
    }
    if ((code === 'Space' || code === 'KeyK') && !e.repeat) {
      e.preventDefault();
      triggerAction('kick');
      return;
    }
    if (code === 'KeyG' && !e.repeat) {
      triggerAction('steam');
    }
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  window.addEventListener('blur', () => {
    keys.clear();
    pointerDown = false;
  });

  domElement.addEventListener('pointerdown', (e) => {
    if (mode !== 'titan') return;
    audio.unlock();
    pointerDown = true;
    pointerBtn = e.button;
    pointerStartX = e.clientX;
    pointerStartY = e.clientY;
    pointerLastX = e.clientX;
    pointerLastY = e.clientY;
    pointerDragged = false;
  });

  window.addEventListener('pointermove', (e) => {
    if (!pointerDown || mode !== 'titan') return;
    const dx = e.clientX - pointerLastX;
    const dy = e.clientY - pointerLastY;
    pointerLastX = e.clientX;
    pointerLastY = e.clientY;
    if (Math.hypot(e.clientX - pointerStartX, e.clientY - pointerStartY) > 5) {
      pointerDragged = true;
    }
    if (pov === '1st') {
      fpYawOffset = THREE.MathUtils.clamp(fpYawOffset - dx * 0.0055, -1.1, 1.1);
      fpPitch = THREE.MathUtils.clamp(fpPitch - dy * 0.0045, -0.75, 0.72);
    } else {
      camYawOffset -= dx * 0.0065;
      camPitch = THREE.MathUtils.clamp(camPitch + dy * 0.005, 0.06, 1.25);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!pointerDown || mode !== 'titan') return;
    const wasClick = !pointerDragged;
    const btn = pointerBtn;
    pointerDown = false;
    if (wasClick) {
      if (btn === 0) triggerAction('punch');
      else if (btn === 2) triggerAction('kick');
    }
  });

  domElement.addEventListener('contextmenu', (e) => {
    if (mode === 'titan') e.preventDefault();
  });

  domElement.addEventListener('wheel', (e) => {
    if (mode !== 'titan' || pov === '1st') return;
    camDist = THREE.MathUtils.clamp(camDist + e.deltaY * 0.025, 13.5, 68.0);
  }, { passive: true });

  // Initial pose
  controls.enabled = false;
  applyTitanTransform();
  if (typeof titan.setAction === 'function') titan.setAction('grip', 0);
  snapCameraImmediate();

  function getDebrisStats() {
    let active = 0;
    let moving = 0;
    let settled = 0;
    let belowGroundCount = 0;
    let minY = Infinity;
    let maxY = -Infinity;
    const samples = [];

    for (let i = 0; i < MAX_DEBRIS; i++) {
      const s = debrisSlots[i];
      if (!s.active) continue;
      active++;
      if (s.settled) settled++;
      else moving++;
      const gY = getTerrainHeight(s.x, s.z) + s.halfH - 0.05;
      if (s.y < gY) belowGroundCount++;
      if (s.y < minY) minY = s.y;
      if (s.y > maxY) maxY = s.y;
      if (samples.length < 12) {
        samples.push({
          x: Number(s.x.toFixed(2)),
          y: Number(s.y.toFixed(3)),
          z: Number(s.z.toFixed(2)),
          vy: Number(s.vy.toFixed(3)),
          settled: s.settled,
          bounces: s.bounces,
        });
      }
    }
    return {
      active,
      moving,
      settled,
      totalSpawned: totalDebrisSpawned,
      minY: Number.isFinite(minY) ? Number(minY.toFixed(3)) : null,
      maxY: Number.isFinite(maxY) ? Number(maxY.toFixed(3)) : null,
      belowGroundCount,
      samples,
    };
  }

  return {
    group,
    excludedFromAO: [shockRing, shockDome, burstPoints],
    setMode,
    getMode: () => mode,
    setPOV,
    togglePOV,
    setMuted: (m) => audio.setMuted(m),
    isMuted: () => audio.muted,
    stepPhysics,
    moveTitan,
    triggerAction,
    reset,
    snapCameraImmediate,
    setPixelRatio(pr) {
      burstUniforms.uPixelRatio.value = Math.min(pr || 1, 2);
    },
    getDebrisStats,
    getDestroyedCounts: () => ({ ...destroyedCounts }),
    testCliffClamp: (x, z) => clampToSkyIsland(x, z),
    setTitanPose(x, z, yaw = 0) {
      const c = clampToSkyIsland(x, z);
      titanPos.set(c.x, getTerrainHeight(c.x, c.z), c.z);
      titanYaw = yaw;
      applyTitanTransform();
      if (mode === 'titan') snapCameraImmediate();
      return { x: titanPos.x, y: titanPos.y, z: titanPos.z, yaw: titanYaw, clamped: c.clamped };
    },
    getState: () => ({
      mode,
      pov,
      position: [Number(titanPos.x.toFixed(3)), Number(titanPos.y.toFixed(3)), Number(titanPos.z.toFixed(3))],
      yaw: Number(titanYaw.toFixed(4)),
      forward: getTitanForward().toArray().map((n) => Number(n.toFixed(4))),
      action: currentAction,
      actionProgress: Number(actionProgress.toFixed(3)),
      atCliffEdge,
      rFromOrigin: Number(Math.hypot(titanPos.x, titanPos.z).toFixed(3)),
      rFromShig: Number(Math.hypot(titanPos.x, titanPos.z - CONFIG.SHIG_CENTER_Z).toFixed(3)),
      zone: world && typeof world.getZoneName === 'function' ? world.getZoneName(titanPos.x, titanPos.z) : 'Unknown',
      destroyed: { ...destroyedCounts },
      debris: getDebrisStats(),
      shockActive,
    }),
  };
}
