// modules/worldgen/noise/simplex.ts
import { createNoise2D } from "simplex-noise";
import { SEED } from "../config/terrain";

// Đơn giản hoá: noise2D với nguồn ngẫu nhiên cố định từ SEED
const noise2D = createNoise2D(() => Math.sin(SEED.length * 999));

export function fractalSimplex2D(
  x: number,
  y: number,
  octaves: number,
  lacunarity: number,
  gain: number
): number {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum  += amp * noise2D(x * freq, y * freq);
    norm += amp;
    amp  *= gain;
    freq *= lacunarity;
  }
  // về [0..1]
  return (sum / (norm || 1) + 1) * 0.5;
}

