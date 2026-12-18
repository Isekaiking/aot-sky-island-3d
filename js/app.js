import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { CONFIG } from './config.js';
import { createAllTextures } from './textures.js';
import { buildWorld } from './world.js';
import { buildColossalTitan } from './titan.js';
import { createTitanGame } from './titanGame.js';
import {
  DEFAULT_SUN_DIR,
  WIND_DIR,
  loadBlueSkyHDRI,
  createSunSprite,
  createSkyDome,
  bakeSkyEnvironment,
  createCloudSea,
  createWaterMaterial,
  createWaterfallMaterial,
  createSteamSystem,
  createGodRays,
  FilmGradeShader,
} from './shaders.js';

const errorLog = [];
window.addEventListener('error', (e) => {
  errorLog.push(String(e.message || e.error || 'Unknown error'));
});
window.addEventListener('unhandledrejection', (e) => {
  errorLog.push(String(e.reason || 'Unhandled rejection'));
});

const PRESET_ORDER = ['topdown', 'behind', 'breach', 'canal', 'orbit', 'underside', 'sunsky'];

const PRESETS = {
  topdown: { pos: [-72, 168, 224], target: [0, 0, 14], label: 'Top-Down Map' },
  behind: { pos: [-8.5, 11.2, 134.0], target: [0, 6.8, 108.5], label: 'Behind Titan' },
  breach: { pos: [-2.4, 3.8, 99.2], target: [0, 8.2, 114.2], label: 'Gate Breach' },
  canal: { pos: [12.8, 9.2, 109.2], target: [2.2, 2.4, 103.4], label: 'Shiganshina Canal' },
  orbit: { pos: [-168, 56, 198], target: [0, -10, 16], label: 'Sky Island Orbit' },
  underside: { pos: [-108, -32, 168], target: [0, -24, 12], label: 'Underside' },
  sunsky: { pos: [20.5, 1.8, 135.5], target: [-3.0, 24.5, 105.5], label: 'Sun & Sky' },
};

const PRESET_ALIASES = {
  topdown: 'topdown',
  'top-down': 'topdown',
  top_down: 'topdown',
  'top-down-map': 'topdown',
  overview: 'topdown',
  reset: 'topdown',
  behind: 'behind',
  behind_titan: 'behind',
  'behind-titan': 'behind',
  breach: 'breach',
  gate_breach: 'breach',
  'gate-breach': 'breach',
  canal: 'canal',
  shiganshina_canal: 'canal',
  'shiganshina-canal': 'canal',
  orbit: 'orbit',
  sky_island_orbit: 'orbit',
  'sky-island-orbit': 'orbit',
  underside: 'underside',
  sky_island_underside: 'underside',
  sunsky: 'sunsky',
  sun_sky: 'sunsky',
  'sun-sky': 'sunsky',
  sun: 'sunsky',
};

function normalizePreset(name) {
  const key = String(name || 'topdown').trim().toLowerCase();
  return PRESET_ALIASES[key] || 'topdown';
}

async function bootstrap() {
  const container = document.getElementById('app');
  const loader = document.getElementById('loader');
  const fpsBadge = document.getElementById('fps-badge');

  // --- Renderer ---
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  let ultraQuality = true;
  const getTargetDpr = () => Math.min(window.devicePixelRatio || 1, ultraQuality ? 2 : 1.25);

  renderer.setPixelRatio(getTargetDpr());
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.94;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // --- Scene & Subtle Aerial Perspective Fog ---
  const scene = new THREE.Scene();
  scene.name = 'AoTSkyIslandScene';
  scene.background = new THREE.Color('#6ea4db');
  scene.fog = new THREE.FogExp2('#bad2ea', 0.00028);

  // --- Camera & OrbitControls (used in Free Fly mode) ---
  const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.3, 2600);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = true;
  controls.enableZoom = true;
  controls.enableRotate = true;
  controls.screenSpacePanning = true;
  controls.minDistance = 8;
  controls.maxDistance = 480;
  controls.minPolarAngle = 0.02;
  controls.maxPolarAngle = Math.PI - 0.04;
  controls.autoRotate = false;
  controls.autoRotateSpeed = 0.55;

  // --- Real CC0 Poly Haven 2K Sunny Blue-Sky HDRI + Exact Sun Alignment ---
  let skyObj = null;
  let sunDir = DEFAULT_SUN_DIR.clone().normalize();
  let hdriInfo = { loaded: false, url: './assets/sky_env_2k.hdr', error: null };

  try {
    const hdri = await loadBlueSkyHDRI(renderer, './assets/sky_env_2k.hdr', -128);
    skyObj = hdri;
    sunDir = hdri.sunDir.clone().normalize();
    hdriInfo = hdri.info;
    scene.add(hdri.mesh);
    scene.environment = hdri.envRT.texture;
    scene.environmentRotation.y = hdri.rotY;
    scene.environmentIntensity = 0.48;
  } catch (err) {
    hdriInfo = { loaded: false, url: './assets/sky_env_2k.hdr', error: String(err.message || err) };
    errorLog.push(`HDRI load fallback: ${hdriInfo.error}`);
    skyObj = createSkyDome(sunDir);
    scene.add(skyObj.mesh);
    try {
      const envRT = bakeSkyEnvironment(renderer, sunDir);
      scene.environment = envRT.texture;
      scene.environmentIntensity = 0.28;
    } catch (e) {
      errorLog.push(`PMREM fallback error: ${e.message || e}`);
    }
  }

  const sunSprite = createSunSprite(sunDir);
  scene.add(sunSprite);

  // --- Sunlight Rig Locked 100% Mathematically to Real HDRI Sun ---
  const sunLight = new THREE.DirectionalLight(0xfff1d6, 2.55);
  sunLight.name = 'HDRILockedKeySun';
  sunLight.position.copy(sunDir).multiplyScalar(240);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(4096, 4096);
  sunLight.shadow.camera.left = -136;
  sunLight.shadow.camera.right = 136;
  sunLight.shadow.camera.top = 136;
  sunLight.shadow.camera.bottom = -136;
  sunLight.shadow.camera.near = 40;
  sunLight.shadow.camera.far = 520;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.04;
  scene.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(0x88bef0, 0x6b6049, 0.56);
  hemiLight.name = 'BlueSkyGrassHemisphere';
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0x80b2e8, 0.36);
  rimLight.name = 'CoolOppositeFill';
  rimLight.position.copy(sunDir).negate().setY(0.32).normalize().multiplyScalar(180);
  scene.add(rimLight);

  const bounceLight = new THREE.DirectionalLight(0xdce6f2, 0.68);
  bounceLight.name = 'CloudBounceFill';
  bounceLight.position.set(-40, -140, 80);
  scene.add(bounceLight);

  // --- Procedural PBR Textures ---
  const maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 8;
  const textures = createAllTextures(THREE);
  Object.values(textures).forEach((tex) => {
    if (tex && tex.isTexture) tex.anisotropy = Math.min(maxAniso, 8);
  });

  // --- Shared Shader Helpers ---
  const shaderFactory = {
    sunDir,
    windDir: WIND_DIR,
    createWaterMaterial: (dir) => createWaterMaterial(dir || sunDir),
    createWaterfallMaterial: (dir) => createWaterfallMaterial(dir || sunDir),
  };

  // --- Build Destructible Sky Island World & Articulated Colossal Titan ---
  const world = buildWorld(textures, shaderFactory);
  scene.add(world.group);

  const titan = buildColossalTitan(textures);
  scene.add(titan.group);

  // --- Cloud Sea, Dynamic Steam/Dust System & God Rays ---
  const cloudSea = createCloudSea(textures.cloudSprite, sunDir, WIND_DIR);
  scene.add(cloudSea.group);

  const breachPos = world.breachCenter
    ? new THREE.Vector3(world.breachCenter.x, (world.breachCenter.y || 0) + 0.85, world.breachCenter.z)
    : new THREE.Vector3(0, 0.85, CONFIG.OUTER_GATE_Z);

  const steamSystem = createSteamSystem(titan.steamAnchors || [], breachPos, textures.steamSprite, WIND_DIR);
  scene.add(steamSystem.group);

  const godRays = createGodRays(sunDir);
  scene.add(godRays.group);

  // Collect animated water & waterfall materials
  const animatedWaterMats = new Set();
  const collectTimeMats = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const m = item && item.isMaterial ? item : item && item.material ? item.material : null;
      if (m && m.uniforms && m.uniforms.uTime) animatedWaterMats.add(m);
    }
  };
  collectTimeMats(world.waterMeshes);
  collectTimeMats(world.waterfallMeshes);

  // --- HUD Elements ---
  const presetButtons = Array.from(document.querySelectorAll('.hud-btn[data-preset]'));
  const actionButtons = Array.from(document.querySelectorAll('.hud-btn[data-action]'));
  const btnModeTitan = document.getElementById('btn-mode-titan');
  const btnModeFree = document.getElementById('btn-mode-free');
  const btnPov = document.getElementById('btn-pov');
  const btnQuality = document.getElementById('btn-quality');
  const btnSfx = document.getElementById('btn-sfx');
  const btnReset = document.getElementById('btn-reset');
  const keyStrip = document.getElementById('key-strip');
  const destroyedTotalEl = document.getElementById('destroyed-total');
  const destroyedBreakdownEl = document.getElementById('destroyed-breakdown');
  const zoneLabelEl = document.getElementById('zone-label');
  const cliffWarningEl = document.getElementById('cliff-warning');

  let activePreset = 'behind';
  let simTime = 0;
  let lastHudKey = '';

  function updateModeButtons(mode) {
    const isTitan = mode === 'titan';
    btnModeTitan.classList.toggle('titan-active', isTitan);
    btnModeFree.classList.toggle('active', !isTitan);
    if (keyStrip) {
      keyStrip.textContent = isTitan
        ? 'WASD Move · Shift Charge · Click/F Punch · Right-Click/Space/K Kick · G Steam Blast · V POV · T Free Fly · R Reset'
        : 'Free Fly: WASD Move · Q/E Height · Shift Fast · Drag Orbit · Scroll Zoom · 1–7 Presets · T Play as Titan';
    }
    if (isTitan) {
      presetButtons.forEach((b) => b.classList.remove('active'));
    }
  }

  function updatePresetButtons(key) {
    presetButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.preset === key));
  }

  // --- Initialize Playable Colossal Titan Game Engine (DEFAULT MODE = 'titan'!) ---
  const titanGame = createTitanGame({
    scene,
    camera,
    controls,
    domElement: renderer.domElement,
    world,
    titan,
    steamSystem,
    textures,
    onHudUpdate(info) {
      const k = `${info.destroyed.total}|${info.destroyed.wall}|${info.destroyed.house}|${info.destroyed.tree}|${info.destroyed.tower}|${info.zone}|${info.atCliffEdge}|${info.pov}|${info.muted}|${info.mode}`;
      if (k === lastHudKey) return;
      lastHudKey = k;
      destroyedTotalEl.textContent = `Destroyed: ${info.destroyed.total}`;
      destroyedBreakdownEl.textContent = `Walls ${info.destroyed.wall} · Houses ${info.destroyed.house} · Trees ${info.destroyed.tree} · Towers ${info.destroyed.tower}`;
      zoneLabelEl.textContent = info.zone;
      cliffWarningEl.classList.toggle('visible', info.atCliffEdge);
      btnPov.textContent = info.pov === '1st' ? 'POV: 1st (V)' : 'POV: 3rd (V)';
      btnPov.classList.toggle('toggle-on', info.pov === '1st');
      btnSfx.textContent = info.muted ? 'SFX Off' : 'SFX';
      btnSfx.classList.toggle('toggle-on', !info.muted);
    },
    onPresetRequest(idx) {
      if (PRESET_ORDER[idx]) applyPreset(PRESET_ORDER[idx]);
    },
    onModeChanged(mode) {
      updateModeButtons(mode);
      refreshWorldStats();
    },
  });
  updateModeButtons('titan');

  // --- Post-Processing Pipeline: Render -> Stats -> GTAO -> Bloom -> Output -> FilmGrade ---
  let lastSceneTriangles = 0;
  let lastSceneCalls = 0;

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const statsCapturePass = {
    enabled: true,
    needsSwap: false,
    clear: false,
    renderToScreen: false,
    setSize() {},
    render() {
      lastSceneTriangles = renderer.info.render.triangles;
      lastSceneCalls = renderer.info.render.calls;
    },
    dispose() {},
  };
  composer.addPass(statsCapturePass);

  const gtaoPass = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
  gtaoPass.output = GTAOPass.OUTPUT.Default;
  gtaoPass.blendIntensity = 0.54;
  gtaoPass.updateGtaoMaterial({
    radius: 2.2,
    distanceExponent: 1.4,
    thickness: 1.6,
    scale: 1.0,
    samples: 12,
    distanceFallOff: 0.85,
    screenSpaceRadius: false,
  });
  gtaoPass.updatePdMaterial({
    lumaPhi: 10.0,
    depthPhi: 2.5,
    normalPhi: 3.5,
    radius: 3.5,
    radiusExponent: 1.5,
    rings: 2,
    samples: 12,
  });
  gtaoPass.setSceneClipBox(new THREE.Box3(
    new THREE.Vector3(-162, -72, -148),
    new THREE.Vector3(154, 24, 148)
  ));

  const gtaoExcludedObjects = [
    skyObj.mesh,
    sunSprite,
    cloudSea.group,
    godRays.group,
    steamSystem.group,
    ...(Array.isArray(world.waterfallMeshes) ? world.waterfallMeshes : []),
    ...(Array.isArray(titanGame.excludedFromAO) ? titanGame.excludedFromAO : []),
  ];
  const origOverrideVisibility = gtaoPass._overrideVisibility.bind(gtaoPass);
  gtaoPass._overrideVisibility = function () {
    origOverrideVisibility();
    for (const obj of gtaoExcludedObjects) {
      if (obj && obj.visible) {
        obj.visible = false;
        gtaoPass._visibilityCache.push(obj);
      }
    }
  };
  composer.addPass(gtaoPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.04,
    0.26,
    2.2
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const filmGradePass = new ShaderPass(FilmGradeShader);
  composer.addPass(filmGradePass);

  // --- Camera Preset Helpers ---
  function setCameraImmediate(px, py, pz, tx, ty, tz) {
    camera.position.set(px, py, pz);
    controls.target.set(tx, ty, tz);
    camera.updateProjectionMatrix();
    controls.update();
  }

  function applyPreset(name) {
    const key = normalizePreset(name);
    activePreset = key;
    if (titanGame.getMode() !== 'freefly') titanGame.setMode('freefly');
    const p = PRESETS[key];
    setCameraImmediate(p.pos[0], p.pos[1], p.pos[2], p.target[0], p.target[1], p.target[2]);
    updatePresetButtons(key);
    renderAtTime(simTime);
  }

  function setQualityMode(ultra) {
    ultraQuality = Boolean(ultra);
    gtaoPass.enabled = ultraQuality;
    const nextDpr = getTargetDpr();
    renderer.setPixelRatio(nextDpr);
    composer.setPixelRatio(nextDpr);
    steamSystem.setPixelRatio(nextDpr);
    titanGame.setPixelRatio(nextDpr);
    btnQuality.textContent = ultraQuality ? 'Ultra AO' : 'Fast';
    btnQuality.classList.toggle('quality-ultra', ultraQuality);
    renderAtTime(simTime);
    refreshWorldStats();
  }

  // --- Wire HUD Buttons ---
  btnModeTitan.addEventListener('click', () => {
    titanGame.setMode('titan');
    updateModeButtons('titan');
    renderAtTime(simTime);
  });
  btnModeFree.addEventListener('click', () => {
    titanGame.setMode('freefly');
    updateModeButtons('freefly');
    renderAtTime(simTime);
  });
  btnPov.addEventListener('click', () => {
    if (titanGame.getMode() !== 'titan') titanGame.setMode('titan');
    titanGame.togglePOV();
    renderAtTime(simTime);
  });
  actionButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (titanGame.getMode() !== 'titan') titanGame.setMode('titan');
      titanGame.triggerAction(btn.dataset.action);
    });
  });
  presetButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      controls.autoRotate = false;
      applyPreset(btn.dataset.preset);
    });
  });
  btnQuality.addEventListener('click', () => setQualityMode(!ultraQuality));
  btnSfx.addEventListener('click', () => {
    titanGame.setMuted(!titanGame.isMuted());
  });
  btnReset.addEventListener('click', () => {
    titanGame.reset();
    if (titanGame.getMode() === 'freefly') {
      applyPreset('topdown');
    } else {
      renderAtTime(simTime);
    }
    refreshWorldStats();
  });

  // --- Free Fly Mode Keyboard Flight (runs ONLY when mode === 'freefly'!) ---
  const freeKeys = new Set();
  const flyVelocity = new THREE.Vector3();
  const forwardVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const desiredVel = new THREE.Vector3();
  const stepVec = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);

  window.addEventListener('keydown', (e) => {
    if (titanGame.getMode() !== 'freefly') return;
    const tag = (e.target && e.target.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const code = e.code;
    if (
      code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
      code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' ||
      code === 'KeyQ' || code === 'KeyE' || code === 'ShiftLeft' || code === 'ShiftRight'
    ) {
      freeKeys.add(code);
      if (code.startsWith('Arrow')) e.preventDefault();
      controls.autoRotate = false;
    } else if (code === 'KeyR' && !e.repeat) {
      flyVelocity.set(0, 0, 0);
      applyPreset('topdown');
    } else if (code === 'Space' && !e.repeat) {
      e.preventDefault();
      controls.autoRotate = !controls.autoRotate;
    }
  });
  window.addEventListener('keyup', (e) => freeKeys.delete(e.code));
  window.addEventListener('blur', () => freeKeys.clear());

  function updateFreeFly(dt) {
    if (titanGame.getMode() !== 'freefly') return;
    const moveFwd =
      (freeKeys.has('KeyW') || freeKeys.has('ArrowUp') ? 1 : 0) -
      (freeKeys.has('KeyS') || freeKeys.has('ArrowDown') ? 1 : 0);
    const moveSide =
      (freeKeys.has('KeyD') || freeKeys.has('ArrowRight') ? 1 : 0) -
      (freeKeys.has('KeyA') || freeKeys.has('ArrowLeft') ? 1 : 0);
    const moveUp = (freeKeys.has('KeyE') ? 1 : 0) - (freeKeys.has('KeyQ') ? 1 : 0);

    desiredVel.set(0, 0, 0);
    if (moveFwd !== 0 || moveSide !== 0 || moveUp !== 0) {
      camera.getWorldDirection(forwardVec);
      forwardVec.y = 0;
      if (forwardVec.lengthSq() < 1e-5) forwardVec.set(0, 0, -1);
      else forwardVec.normalize();
      rightVec.crossVectors(forwardVec, worldUp).normalize();
      desiredVel.addScaledVector(forwardVec, moveFwd);
      desiredVel.addScaledVector(rightVec, moveSide);
      desiredVel.y += moveUp;
      if (desiredVel.lengthSq() > 1) desiredVel.normalize();
      const dist = camera.position.distanceTo(controls.target);
      const baseSpeed = THREE.MathUtils.clamp(dist * 0.65, 18, 120);
      const sprint = freeKeys.has('ShiftLeft') || freeKeys.has('ShiftRight') ? 3.2 : 1.0;
      desiredVel.multiplyScalar(baseSpeed * sprint);
    }

    flyVelocity.lerp(desiredVel, 1 - Math.exp(-9.0 * dt));
    if (flyVelocity.lengthSq() > 1e-4) {
      stepVec.copy(flyVelocity).multiplyScalar(dt);
      camera.position.add(stepVec);
      controls.target.add(stepVec);
    }
  }

  // --- Scene Update & Render ---
  function renderAtTime(t) {
    simTime = t;
    skyObj.update(t);
    cloudSea.update(t);
    steamSystem.update(t);
    godRays.update(t);
    if (typeof world.update === 'function') world.update(t);
    animatedWaterMats.forEach((m) => { m.uniforms.uTime.value = t; });
    composer.render();
  }

  // Initial landing render: Playable Colossal Titan 3rd-Person Chase View!
  titanGame.snapCameraImmediate();
  renderAtTime(0);

  // Compute deterministic world/titan bounding boxes
  scene.updateMatrixWorld(true);
  const worldBox = new THREE.Box3().setFromObject(world.group);
  const titanBox = new THREE.Box3().setFromObject(titan.group);
  const toPlainBox = (b) => ({
    min: [Number(b.min.x.toFixed(3)), Number(b.min.y.toFixed(3)), Number(b.min.z.toFixed(3))],
    max: [Number(b.max.x.toFixed(3)), Number(b.max.y.toFixed(3)), Number(b.max.z.toFixed(3))],
  });

  window.__sunDir = {
    x: Number(sunDir.x.toFixed(5)),
    y: Number(sunDir.y.toFixed(5)),
    z: Number(sunDir.z.toFixed(5)),
  };
  window.__windDir = {
    x: Number(WIND_DIR.x.toFixed(5)),
    y: Number(WIND_DIR.y.toFixed(5)),
    z: Number(WIND_DIR.z.toFixed(5)),
  };
  window.__hdriInfo = hdriInfo;
  window.__scene = scene;
  window.__titanGame = {
    setMode: titanGame.setMode,
    getMode: titanGame.getMode,
    getState: titanGame.getState,
    stepPhysics: (dt) => {
      titanGame.stepPhysics(dt);
      renderAtTime(simTime + dt);
      refreshWorldStats();
    },
    moveTitan: (fwd, turn, dt, sprint) => {
      titanGame.moveTitan(fwd, turn, dt, sprint);
      titanGame.stepPhysics(0.001);
      renderAtTime(simTime);
      refreshWorldStats();
      return titanGame.getState();
    },
    triggerAction: (name) => {
      const ok = titanGame.triggerAction(name);
      renderAtTime(simTime);
      refreshWorldStats();
      return ok;
    },
    setPOV: (p) => {
      titanGame.setPOV(p);
      renderAtTime(simTime);
      refreshWorldStats();
    },
    togglePOV: () => {
      titanGame.togglePOV();
      renderAtTime(simTime);
      refreshWorldStats();
    },
    setTitanPose: (x, z, yaw) => {
      const res = titanGame.setTitanPose(x, z, yaw);
      renderAtTime(simTime);
      refreshWorldStats();
      return res;
    },
    reset: () => {
      titanGame.reset();
      renderAtTime(simTime);
      refreshWorldStats();
    },
    getDebrisStats: titanGame.getDebrisStats,
    testCliffClamp: titanGame.testCliffClamp,
    getDestroyedCounts: titanGame.getDestroyedCounts,
  };

  function refreshWorldStats() {
    window.__worldStats = {
      triangles: lastSceneTriangles,
      calls: lastSceneCalls,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      islandBounds: toPlainBox(worldBox),
      titanBounds: toPlainBox(titanBox),
      wallHeight: CONFIG.WALL_HEIGHT,
      titanHeight: CONFIG.TITAN_HEIGHT,
      titanToWallRatio: Number((CONFIG.TITAN_HEIGHT / CONFIG.WALL_HEIGHT).toFixed(3)),
      qualityMode: ultraQuality ? 'ultra' : 'fast',
      aoEnabled: gtaoPass.enabled,
      iblEnabled: Boolean(scene.environment),
      hdriLoaded: Boolean(hdriInfo.loaded),
      sunDir: window.__sunDir,
      windDir: window.__windDir,
      gameMode: titanGame.getMode(),
      destroyedCounts: titanGame.getDestroyedCounts(),
      destructiblesCount: Array.isArray(world.destructibles) ? world.destructibles.length : 0,
      steamVelocity: steamSystem.steamVelocity,
      dustVelocity: steamSystem.dustVelocity,
      activePreset,
      cameraPos: [
        Number(camera.position.x.toFixed(2)),
        Number(camera.position.y.toFixed(2)),
        Number(camera.position.z.toFixed(2)),
      ],
      cameraTarget: [
        Number(controls.target.x.toFixed(2)),
        Number(controls.target.y.toFixed(2)),
        Number(controls.target.z.toFixed(2)),
      ],
      worldStats: world.stats || {},
      titanStats: titan.stats || {},
      errors: errorLog,
    };
  }

  refreshWorldStats();

  // --- Deterministic Camera/Frame Verification Hooks ---
  window.__setCamera = (px, py, pz, tx, ty, tz) => {
    if (titanGame.getMode() !== 'freefly') titanGame.setMode('freefly');
    controls.autoRotate = false;
    flyVelocity.set(0, 0, 0);
    setCameraImmediate(px, py, pz, tx, ty, tz);
    renderAtTime(simTime);
    refreshWorldStats();
  };

  window.__setPreset = (name) => {
    controls.autoRotate = false;
    flyVelocity.set(0, 0, 0);
    applyPreset(name);
    refreshWorldStats();
  };

  window.__renderFrame = (frame = 0, total = 1) => {
    const safeTotal = Math.max(Number(total) || 1, 1);
    const t = (Number(frame) / safeTotal) * 12.0;
    if (titanGame.getMode() === 'freefly') controls.update();
    renderAtTime(t);
    refreshWorldStats();
  };

  window.__ready = true;
  if (loader) loader.classList.add('hidden');

  // --- Resize Handler ---
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const nextDpr = getTargetDpr();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(nextDpr);
    renderer.setSize(w, h);
    composer.setPixelRatio(nextDpr);
    composer.setSize(w, h);
    gtaoPass.setSize(w, h);
    bloomPass.resolution.set(w, h);
    steamSystem.setPixelRatio(nextDpr);
    titanGame.setPixelRatio(nextDpr);
    renderAtTime(simTime);
  });

  // --- Main Game Loop ---
  const clock = new THREE.Clock();
  let fpsAccumTime = 0;
  let fpsFrames = 0;

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    titanGame.stepPhysics(dt);
    if (titanGame.getMode() === 'freefly') {
      updateFreeFly(dt);
      controls.update();
    }
    renderAtTime(simTime + dt);
    refreshWorldStats();

    fpsAccumTime += dt;
    fpsFrames += 1;
    if (fpsAccumTime >= 0.35 && fpsBadge) {
      const fps = Math.round(fpsFrames / Math.max(fpsAccumTime, 0.001));
      fpsBadge.textContent = `${fps} FPS`;
      fpsAccumTime = 0;
      fpsFrames = 0;
    }
  }
  animate();
}

bootstrap().catch((err) => {
  errorLog.push(String(err && err.stack ? err.stack : err));
  window.__worldStats = { errors: errorLog };
  window.__ready = false;
  console.error('AoT Sky Island init failed:', err);
});
