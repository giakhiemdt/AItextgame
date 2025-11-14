// modules/worldgen/utils/noise.ts moved to modules/noise/noise.ts
// Lightweight deterministic value noise + FBM for terrain

// Simple integer hash to [0,1]
const hash2 = (x: number, y: number, seed: number) => {
  // Robert Jenkins' 32 bit integer hash mixed with seed
  let h = x | 0;
  h = (h + 0x7ed55d16 + (h << 12)) | 0;
  h = (h ^ 0xc761c23c ^ (h >>> 19)) | 0;
  h = (h + 0x165667b1 + (h << 5)) | 0;
  h = (h + y + (h << 16)) | 0;
  h = (h ^ 0xd3a2646c ^ (h >>> 9)) | 0;
  h = (h + 0xfd7046c5 + (h << 3)) | 0;
  h = (h ^ 0xb55a4f09 ^ (h >>> 16)) | 0;
  h ^= seed | 0;
  // Convert to [0,1]
  return ((h >>> 0) % 1024) / 1024;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (t: number) => t * t * (3 - 2 * t);

// 2D value noise with bilinear interpolation
export const valueNoise2D = (x: number, y: number, seed: number) => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;

  const v00 = hash2(xi, yi, seed);
  const v10 = hash2(xi + 1, yi, seed);
  const v01 = hash2(xi, yi + 1, seed);
  const v11 = hash2(xi + 1, yi + 1, seed);

  const u = smoothstep(xf);
  const v = smoothstep(yf);

  const i1 = lerp(v00, v10, u);
  const i2 = lerp(v01, v11, u);
  return lerp(i1, i2, v);
};

// Fractal Brownian Motion (FBM) of value noise
export const fbm2D = (
  x: number,
  y: number,
  seed: number,
  octaves = 4,
  lacunarity = 2.0,
  gain = 0.5
) => {
  let amp = 0.5;
  let freq = 1.0;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + i * 1013);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / (norm || 1);
};

// Combined continent mask: low-frequency FBM blended with radial falloff
export const continentMask = (
  x: number,
  y: number,
  seed: number,
  cfg: { frequency: number; octaves: number; lacunarity: number; gain: number; radialBias?: number; warpFrequency?: number; warpStrength?: number },
  domain: { xmin: number; xmax: number; ymin: number; ymax: number }
) => {
  // Domain warp to make jagged/coastline irregular
  const wf = cfg.warpFrequency ?? (cfg.frequency * 3);
  const ws = cfg.warpStrength ?? 0;
  const wx = fbm2D(x * wf, y * wf, seed + 777, 3, 2.0, 0.5) * 2 - 1; // [-1,1]
  const wy = fbm2D(x * wf, y * wf, seed + 1313, 3, 2.0, 0.5) * 2 - 1;
  const xw = x + wx * ws;
  const yw = y + wy * ws;
  const base = fbm2D(xw * cfg.frequency, yw * cfg.frequency, seed, cfg.octaves, cfg.lacunarity, cfg.gain);
  const width = domain.xmax - domain.xmin;
  const height = domain.ymax - domain.ymin;
  const nx = ((x - domain.xmin) / width) * 2 - 1; // [-1,1]
  const ny = ((y - domain.ymin) / height) * 2 - 1;
  const r = Math.sqrt(nx * nx + ny * ny); // 0 center -> ~1 edge
  const radial = Math.max(0, 1 - r);
  const bias = cfg.radialBias ?? 0.35; // how strong radial keeps land in center
  return base * (1 - bias) + Math.pow(radial, 1.2) * bias; // 0..1
};
