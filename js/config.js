/**
 * Attack on Titan — Floating Sky Island canonical constants & terrain height.
 * Exact canon wall diameter ratios: Sina 500km : Rose 760km : Maria 960km
 * -> radii 250 : 380 : 480 -> scaled 1 : 5 (50.0 : 76.0 : 96.0).
 * Wall height 50m -> 10.0 units; Colossal Titan 60m -> 12.0 units (exact 1.2x).
 */

export const CONFIG = Object.freeze({
  // Concentric wall radii (exact 250 : 380 : 480 canon ratios)
  R_SINA: 50.0,
  R_ROSE: 76.0, // gap from Sina = 26.0 (130 km)
  R_MARIA: 96.0, // gap from Rose = 20.0 (100 km)
  R_ISLAND: 126.0,

  // Vertical & structural dimensions
  WALL_HEIGHT: 10.0, // 50m canon
  WALL_THICKNESS: 2.4,
  TITAN_HEIGHT: 12.0, // 60m canon (exact 1.2x wall height)
  ISLAND_DEPTH: 58.0,

  // Shiganshina (Maria South) & Colossal Titan hero breach geometry
  SHIG_RADIUS: 16.5,
  SHIG_CENTER_Z: 96.0,
  OUTER_GATE_Z: 112.5,
  BREACH_HALF_W: 2.2,
  TITAN_POS: Object.freeze({ x: 0.0, y: 0.0, z: 115.6 }),

  // District radii
  MARIA_DIST_R: 12.5,
  ROSE_DIST_R: 11.0,
  SINA_DIST_R: 9.5,
  MITRAS_R: 12.5,
});

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Deterministic terrain elevation (Y-up).
 * Strictly 0.0 inside r <= 118 around origin AND inside Shiganshina
 * (hypot(x, z - 96) <= 21) so all walls, districts, houses, and the
 * Colossal Titan ground cleanly at y = 0.0.
 * Gentle subtle rim hills (0.0 to 2.2) rise near the outer rocky edge
 * 118 < r < 126 outside districts.
 */
export function getTerrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const shigDist = Math.hypot(x, z - CONFIG.SHIG_CENTER_Z);

  // Flat guaranteed buildable basin covering all walls, districts, and Titan
  if (r <= 118.0 || shigDist <= 21.0) {
    return 0.0;
  }

  // Smooth fade-in from r = 118 -> 122.5, tapering slightly right at cliff lip
  const innerMask = smoothstep(118.0, 122.5, r);
  const shigMask = smoothstep(21.0, 25.5, shigDist);
  const outerTaper = 1.0 - 0.25 * smoothstep(124.2, CONFIG.R_ISLAND, r);

  // Subtle organic rolling rim undulations (normalized to [0, 1])
  const theta = Math.atan2(z, x);
  const wave1 = 0.5 + 0.5 * Math.sin(theta * 5.0 + 0.45) * Math.cos(r * 0.35);
  const wave2 = 0.5 + 0.5 * Math.sin(theta * 11.0 - 1.3 + r * 0.22);
  const wave3 = 0.5 + 0.5 * Math.cos(theta * 17.0 + 2.1);
  const rimNoise = wave1 * 0.52 + wave2 * 0.33 + wave3 * 0.15;

  const h = innerMask * shigMask * outerTaper * (0.35 + 1.85 * rimNoise);
  return Math.max(0.0, Math.min(2.2, h));
}
