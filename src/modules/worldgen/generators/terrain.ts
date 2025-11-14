// modules/worldgen/generators/terrain.ts
import fs from "fs";
import path from "path";
import {
  WIDTH,
  HEIGHT,
  MIN_CONTINENTS,
  MAX_CONTINENTS,
  MIN_CENTER_DIST,
  CONTINENT,
  HEIGHT_NOISE,
  SEED,
  GLOBAL_MASK,
} from "../config/terrain";
import { COAST_VARIATION, RIDGE, PEAKS } from "../config/terrain";
import { fractalSimplex2D } from "../noise/simplex";
import { smoothstep, length2 } from "../utils/math";
import { ISLANDS } from "../config/terrain";

type ContinentCenter = { cx: number; cy: number; warpOffset: number; angle: number; anisotropy: number; lpExp: number };
type MountainPeak = {
  x: number; y: number;
  amp: number;            // 0..1
  angle: number;          // radians
  along: number;          // radius along direction (px)
  across: number;         // radius across direction (px)
  asym: number;           // -0.45..0.45 (wider one side)
  exp: number;            // falloff exponent 1.2..2.0
  nOff: number;           // noise offset for irregularity
};

function pickContinentCenters(n: number): ContinentCenter[] {
  const centers: ContinentCenter[] = [];
  if (n <= 1) {
    // 1 lục địa: đặt ở trung tâm với chút jitter
    const jx = (Math.random() - 0.5) * WIDTH * 0.04;
    const jy = (Math.random() - 0.5) * HEIGHT * 0.04;
    centers.push({
      cx: WIDTH * 0.5 + jx,
      cy: HEIGHT * 0.5 + jy,
      warpOffset: Math.random() * 10000,
      angle: Math.random() * Math.PI,
      anisotropy: 0.8 + Math.random() * 1.4,
      lpExp: 1.2 + Math.random() * 1.8,
    });
  } else if (n === 2) {
    // 2 lục địa: bố trí trái/phải đối xứng vừa phải
    const midY = HEIGHT * 0.5 + (Math.random() - 0.5) * HEIGHT * 0.06;
    const leftX = WIDTH * 0.33 + (Math.random() - 0.5) * WIDTH * 0.05;
    const rightX = WIDTH * 0.67 + (Math.random() - 0.5) * WIDTH * 0.05;
    centers.push({ cx: leftX, cy: midY, warpOffset: Math.random() * 10000, angle: Math.random()*Math.PI, anisotropy: 0.7 + Math.random()*1.3, lpExp: 1.2 + Math.random()*1.8 });
    centers.push({ cx: rightX, cy: midY, warpOffset: Math.random() * 10000, angle: Math.random()*Math.PI, anisotropy: 0.7 + Math.random()*1.3, lpExp: 1.2 + Math.random()*1.8 });
  } else {
    // n > 2: fallback random có khoảng cách tối thiểu
    let guard = 0;
    while (centers.length < n && guard++ < 5000) {
      const marginX = WIDTH * 0.15;
      const marginY = HEIGHT * 0.15;
      const cx = marginX + Math.random() * (WIDTH - 2 * marginX);
      const cy = marginY + Math.random() * (HEIGHT - 2 * marginY);
      if (centers.every((c) => length2(cx, cy, c.cx, c.cy) >= MIN_CENTER_DIST)) {
        centers.push({ cx, cy, warpOffset: Math.random() * 10000, angle: Math.random()*Math.PI, anisotropy: 0.7 + Math.random()*1.2, lpExp: 1.2 + Math.random()*1.8 });
      }
    }
  }
  if (centers.length === 0) {
    centers.push({ cx: WIDTH * 0.5, cy: HEIGHT * 0.5, warpOffset: 0, angle: Math.random()*Math.PI, anisotropy: 1.4, lpExp: 2.0 });
  }
  return centers;
}

function continentValueAt(x: number, y: number, c: ContinentCenter): number {
  // toạ độ tương đối theo tâm
  const nx = (x - c.cx) / WIDTH;
  const ny = (y - c.cy) / HEIGHT;

  // rotate theo góc riêng của từng lục địa để tạo dáng không tròn
  const ca = Math.cos(c.angle), sa = Math.sin(c.angle);
  const rx = nx * ca - ny * sa;
  const ry = nx * sa + ny * ca;

  // anisotropy: kéo dãn ellipse (trục x dài/nhỏ tuỳ hệ số)
  const ax = rx / (CONTINENT.radialBias * c.anisotropy);
  const ay = ry / (CONTINENT.radialBias / c.anisotropy);
  // Lp-norm để thành siêu elip không tròn đều
  const p = c.lpExp;
  const radial = Math.pow(Math.pow(Math.abs(ax), p) + Math.pow(Math.abs(ay), p), 1 / p);

  // domain warp nhẹ để bờ méo tự nhiên
  const w =
    fractalSimplex2D(
      nx * CONTINENT.warpFrequency + c.warpOffset,
      ny * CONTINENT.warpFrequency + c.warpOffset,
      2,
      2.0,
      0.5
    ) * 2 - 1;
  const wx = nx + (w * CONTINENT.warpStrength) / WIDTH;
  const wy = ny + (w * CONTINENT.warpStrength) / HEIGHT;

  // Macro-noise: định hình khối lục địa (tần số thấp, ít octave)
  const macro = fractalSimplex2D(
    wx * (CONTINENT.frequency * 0.55) * WIDTH,
    wy * (CONTINENT.frequency * 0.55) * HEIGHT,
    2,
    2.0,
    0.5
  );

  // Detail-noise: chi tiết bờ biển (tần số cao hơn)
  const detail = fractalSimplex2D(
    wx * (CONTINENT.frequency * 2.2) * WIDTH,
    wy * (CONTINENT.frequency * 2.2) * HEIGHT,
    Math.max(3, CONTINENT.octaves - 1),
    CONTINENT.lacunarity,
    CONTINENT.gain
  );

  // Ridged variant to tạo gồ ghề rõ hơn ở bờ
  const ridged = 1 - Math.abs(detail * 2 - 1); // 0..1, sườn nhọn
  const jagged = detail * 0.4 + ridged * 0.6;  // pha trộn, thiên về ridged

  // radial falloff để ưu tiên gần tâm (nhưng bớt ảnh tròn nhờ ellipse ở trên)
  const falloff = 1 - smoothstep(0.6, 1.25, radial);

  // Giảm lỗ nội địa: trọng số chi tiết chỉ mạnh khi gần ngưỡng bờ
  // macro ở sâu trong đất → weight nhỏ; gần bờ → weight lớn
  const bandCenter = CONTINENT.threshold;
  const bandWidth = CONTINENT.coastWidth * 4.0; // mở rộng hơn → ảnh hưởng rộng quanh bờ
  const nearCoast = 1 - Math.abs(macro - bandCenter) / Math.max(1e-6, bandWidth);
  const detailWeight = Math.max(0, Math.min(1, nearCoast));

  // Tăng ảnh hưởng chi tiết ở bờ để bề mặt gồ ghề hơn
  const base = (macro * (1 - 0.55 * detailWeight)) + (jagged * 0.55 * detailWeight);

  // Boost interior nhẹ để giảm hồ lớn trong lõi lục địa
  const interiorBoost = Math.max(0, (1 - radial)) * 0.10; // 0..0.10

  // Giá trị cuối cùng
  return Math.max(0, Math.min(1, base * falloff + interiorBoost));
}

function inlandHeightAt(x: number, y: number): number {
  const h = fractalSimplex2D(
    x * HEIGHT_NOISE.frequency,
    y * HEIGHT_NOISE.frequency,
    HEIGHT_NOISE.octaves,
    HEIGHT_NOISE.lacunarity,
    HEIGHT_NOISE.gain
  );
  return Math.pow(h, 1.2);
}

// ==== Ridged, oriented mountain chains ====
function rot(x: number, y: number, a: number): [number, number] {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

function ridgeOctave(u: number, v: number): number {
  // one octave of simplex via fractalSimplex2D with octaves=1
  const n = fractalSimplex2D(u, v, 1, 2.0, 0.5) * 2 - 1; // [-1,1]
  let r = 1 - Math.abs(n); // [0,1]
  r *= r; // sharpen
  return r;
}

function ridgedMFOriented(
  x: number, y: number,
  angle: number,
  baseFreq: number,
  alongScale: number,
  acrossScale: number,
  octaves: number,
  lacunarity: number,
  gain: number,
  offsetX = 0,
  offsetY = 0
): number {
  let sum = 0, amp = 0.5, freq = 1.0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const [u0, v0] = rot(x + offsetX, y + offsetY, angle);
    const u = u0 * baseFreq * alongScale * freq;
    const v = v0 * baseFreq * acrossScale * freq;
    const r = ridgeOctave(u, v);
    sum += amp * r;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / Math.max(1e-6, norm);
}

export function generateTerrain(): Promise<void> {
  return new Promise((resolve, reject) => {
  const continentsCount = Math.floor(
    MIN_CONTINENTS + Math.random() * (MAX_CONTINENTS - MIN_CONTINENTS + 1)
  );
  const centers = pickContinentCenters(continentsCount);

  const outDir = path.join(process.cwd(), "data");
  fs.mkdirSync(outDir, { recursive: true });

  const meta = {
    width: WIDTH,
    height: HEIGHT,
    seed: SEED,
    quantization: "uint8-0..255",
    files: {
      heightBin: "terrain.height.u8.bin",
      landMaskBin: "terrain.landmask.u8.bin",
    },
    continents: centers.map((c, i) => ({ id: i + 1, cx: Math.round(c.cx), cy: Math.round(c.cy) })),
    params: { CONTINENT, HEIGHT_NOISE, GLOBAL_MASK, ISLANDS, COAST_VARIATION, RIDGE },
  };
  fs.writeFileSync(path.join(outDir, "terrain.meta.json"), JSON.stringify(meta, null, 2));

  const heightStream = fs.createWriteStream(path.join(outDir, meta.files.heightBin));
  const landStream = fs.createWriteStream(path.join(outDir, meta.files.landMaskBin));

  console.log(`→ Generating ${WIDTH}×${HEIGHT}… Continents: ${continentsCount}`);
  console.time("done");

  // --- helper: full value field at (x,y) including envelope + islands ---
  function fieldAt(x: number, y: number): number {
    let v = 0;
    for (const c of centers) v = Math.max(v, continentValueAt(x, y, c));

    // envelope
    const cx = WIDTH * 0.5, cy = HEIGHT * 0.5;
    const ex = (x - cx) / (cx * GLOBAL_MASK.radiusX);
    const ey = (y - cy) / (cy * GLOBAL_MASK.radiusY);
    const er = Math.hypot(ex, ey);
    const band = GLOBAL_MASK.softness;
    const envelope = 1 - Math.max(0, Math.min(1, (er - (1 - band * 0.5)) / Math.max(1e-6, band)));
    v *= Math.max(0, envelope);

    // islands (only in oceans)
    if (ISLANDS.enabled) {
      const oceanWeight = Math.max(0, 1 - envelope);
      const xn = x / WIDTH, yn = y / HEIGHT;
      const edgeMin = Math.min(xn, yn, 1 - xn, 1 - yn);
      const edgeGuard = smoothstep(0.0, ISLANDS.edgeMargin, edgeMin);

      const iw = fractalSimplex2D(
        x * ISLANDS.warpFrequency,
        y * ISLANDS.warpFrequency,
        2, 2.0, 0.5
      ) * 2 - 1;
      const ix = x + iw * ISLANDS.warpStrength;
      const iy = y + iw * ISLANDS.warpStrength;

      const n = fractalSimplex2D(
        ix * ISLANDS.frequency,
        iy * ISLANDS.frequency,
        ISLANDS.octaves,
        ISLANDS.lacunarity,
        ISLANDS.gain
      );
      const cov = fractalSimplex2D(
        x * ISLANDS.coverageFrequency,
        y * ISLANDS.coverageFrequency,
        2, 2.0, 0.5
      );
      let island = Math.max(0, (n - ISLANDS.baseThreshold) / Math.max(1e-6, 1 - ISLANDS.baseThreshold));
      island *= cov * oceanWeight * edgeGuard;
      v = Math.max(v, island * ISLANDS.strength);
    }
    return v;
  }

  // Calibrate threshold so that land (coast+land) ~ target coverage
  const targetCoverage = 1 / 3; // ~33%
  function estimateCoverage(th: number): number {
    const cw = CONTINENT.coastWidth;
    const coastLow = th - cw;
    const sx = 800; // coarse grid sampling
    const sy = Math.round((HEIGHT / WIDTH) * sx);
    let cnt = 0;
    for (let j = 0; j < sy; j++) {
      const y = Math.floor((j / sy) * HEIGHT);
      for (let i = 0; i < sx; i++) {
        const x = Math.floor((i / sx) * WIDTH);
        const v = fieldAt(x, y);
        if (v >= coastLow) cnt++;
      }
    }
    return cnt / (sx * sy);
  }

  // binary search threshold in [0.35..0.60]
  let thLo = 0.35, thHi = 0.60, bestTh = CONTINENT.threshold;
  for (let it = 0; it < 8; it++) {
    const mid = (thLo + thHi) * 0.5;
    const cov = estimateCoverage(mid);
    bestTh = mid;
    if (cov > targetCoverage) {
      // too much land → raise threshold
      thLo = mid;
    } else {
      // too little land → lower threshold
      thHi = mid;
    }
  }
  const dynamicThreshold = bestTh;
  // === Mountain peak seeds (sparse) ===
  const peaks: MountainPeak[] = [];
  const rng = () => Math.random();
  const targetPeaks = continentsCount === 1 ? PEAKS.oneContinent : PEAKS.twoContinents;
  let guardPeaks = 0;
  while (peaks.length < targetPeaks && guardPeaks++ < targetPeaks * 50) {
    const x = Math.floor(rng() * WIDTH);
    const y = Math.floor(rng() * HEIGHT);
    const v = fieldAt(x, y);
    // Only pick deep inland points
    if (v > dynamicThreshold + 0.08) {
      const amp = 0.75 + rng() * 0.35; // 0.75..1.1
      const ang = RIDGE.angleRad + (rng() - 0.5) * 1.2; // follow global trend but with variety
      const along = 800 + rng() * 1600;  // 800..2400 px
      const across = 420 + rng() * 900;  // 420..1320 px
      const asym = (rng() - 0.5) * 0.9;  // -0.45..0.45
      const exp = 1.2 + rng() * 0.9;    // 1.2..2.1
      const nOff = rng() * 10000;
      peaks.push({ x, y, amp, angle: ang, along, across, asym, exp, nOff });
    }
  }

  // Place peaks into a coarse grid for fast lookup
  const CELL = 1200;
  const GW = Math.ceil(WIDTH / CELL), GH = Math.ceil(HEIGHT / CELL);
  const grid: MountainPeak[][] = Array.from({ length: GW * GH }, () => []);
  for (const p of peaks) {
    const gx = Math.min(GW - 1, Math.max(0, Math.floor(p.x / CELL)));
    const gy = Math.min(GH - 1, Math.max(0, Math.floor(p.y / CELL)));
    grid[gy * GW + gx].push(p);
  }

  function peakFieldAt(x: number, y: number): number {
    const gx = Math.min(GW - 1, Math.max(0, Math.floor(x / CELL)));
    const gy = Math.min(GH - 1, Math.max(0, Math.floor(y / CELL)));
    let best1 = 0, best2 = 0;
    for (let oy = -1; oy <= 1; oy++) {
      const yy = gy + oy; if (yy < 0 || yy >= GH) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const xx = gx + ox; if (xx < 0 || xx >= GW) continue;
        const arr = grid[yy * GW + xx];
        for (const p of arr) {
          // Rotate into peak local frame
          const dx = x - p.x, dy = y - p.y;
          const ca = Math.cos(p.angle), sa = Math.sin(p.angle);
          const rx = dx * ca - dy * sa;
          const ry = dx * sa + dy * ca;
          // Asymmetric along-scale (wider to one side)
          const alongScale = rx >= 0 ? p.along * (1 + p.asym) : p.along * (1 - p.asym);
          const acrossScale = p.across;
          // Irregular edge via noise distortion (~10–20%)
          const n = fractalSimplex2D((x + p.nOff) * 0.0018, (y - p.nOff) * 0.0018, 2, 2.0, 0.5);
          const distort = 1 + (n - 0.5) * 0.35;
          const qx = rx / (alongScale * distort);
          const qy = ry / (acrossScale * (1 + (0.5 - n) * 0.25));
          const r = Math.sqrt(qx * qx + qy * qy);
          const t = Math.max(0, 1 - Math.pow(r, p.exp));
          const val = p.amp * t * t; // sharpen peak
          if (val > best1) { best2 = best1; best1 = val; }
          else if (val > best2) { best2 = val; }
        }
      }
    }
    // Blend top-2 contributions for smoother ranges
    return Math.min(1, best1 * 0.65 + best2 * 0.35);
  }
  for (let y = 0; y < HEIGHT; y++) {
    const heightRow = Buffer.allocUnsafe(WIDTH);
    const landRow = Buffer.allocUnsafe(WIDTH);

    for (let x = 0; x < WIDTH; x++) {
      let val = 0;
      for (const c of centers) {
        val = Math.max(val, continentValueAt(x, y, c));
      }

      // Global central envelope (ellipse ở giữa) + warp nhẹ để không đều
      // Chuẩn hoá tâm và bán trục theo GLOBAL_MASK
      const cx = WIDTH * 0.5, cy = HEIGHT * 0.5;
      const gw = fractalSimplex2D(
        x * GLOBAL_MASK.warpFrequency,
        y * GLOBAL_MASK.warpFrequency,
        2, 2.0, 0.5
      ) * 2 - 1;
      const xgw = x + gw * GLOBAL_MASK.warpStrength;
      const ygw = y + gw * GLOBAL_MASK.warpStrength;
      const ex = (xgw - cx) / (cx * GLOBAL_MASK.radiusX);
      const ey = (ygw - cy) / (cy * GLOBAL_MASK.radiusY);
      const er = Math.hypot(ex, ey); // =1 là mép ellipse
      const band = GLOBAL_MASK.softness;
      const envelope = 1 - Math.max(0, Math.min(1, (er - (1 - band*0.5)) / Math.max(1e-6, band)));
      val *= Math.max(0, envelope);

      // === Small islands / archipelagos outside the central envelope ===
      if (ISLANDS.enabled) {
        // Ocean-only weight (1 ở ngoài ellipse)
        const oceanWeight = Math.max(0, 1 - envelope);

        // Edge guard to avoid touching borders
        const xn = x / WIDTH, yn = y / HEIGHT;
        const edgeMin = Math.min(xn, yn, 1 - xn, 1 - yn);
        const edgeGuard = smoothstep(0.0, ISLANDS.edgeMargin, edgeMin);

        // Domain warp for island noise
        const iw = fractalSimplex2D(
          x * ISLANDS.warpFrequency,
          y * ISLANDS.warpFrequency,
          2, 2.0, 0.5
        ) * 2 - 1;
        const ix = x + iw * ISLANDS.warpStrength;
        const iy = y + iw * ISLANDS.warpStrength;

        // Base island field (detail)
        const n = fractalSimplex2D(
          ix * ISLANDS.frequency,
          iy * ISLANDS.frequency,
          ISLANDS.octaves,
          ISLANDS.lacunarity,
          ISLANDS.gain
        );
        // Coverage field (cluster/archipelago density)
        const cov = fractalSimplex2D(
          x * ISLANDS.coverageFrequency,
          y * ISLANDS.coverageFrequency,
          2, 2.0, 0.5
        );

        // Gate by coverage threshold để chỉ vài cụm được phép sinh
        const covGate = Math.max(0, (cov - ISLANDS.coverageThreshold) / Math.max(1e-6, 1 - ISLANDS.coverageThreshold));

        // Ưu tiên vị trí trái/phải lục địa và gần trung tuyến ngang
        const hx = Math.abs((x - cx) / cx);        // 0 ở giữa, 1 ở hai biên trái/phải
        const vy = Math.abs((y - cy) / cy);        // 0 ở giữa dọc, 1 ở trên/dưới
        const leftRight = smoothstep(0.35, 0.85, hx);     // cao khi xa tâm theo X
        const midBand   = 1 - smoothstep(0.45, 0.90, vy); // cao khi gần giữa theo Y
        const posGate   = leftRight * midBand;            // ưu tiên hai dải trái/phải

        let island = Math.max(0, (n - ISLANDS.baseThreshold) / Math.max(1e-6, 1 - ISLANDS.baseThreshold));
        island = Math.pow(island, 0.55);           // nở biên mạnh → đảo to đáng kể
        island *= covGate * covGate;               // mạnh ở lõi cụm, loại nhiều vùng rìa
        island *= posGate;                         // ưu tiên trái/phải lục địa
        island *= oceanWeight;   // only outside central continent
        island *= edgeGuard;     // keep margin from edges

        val = Math.max(val, island * ISLANDS.strength);
      }

      let landMaskU8 = 0;
      let height01: number;

      // per-pixel coast width variation
      const nVar = fractalSimplex2D(x * COAST_VARIATION.frequency, y * COAST_VARIATION.frequency, 2, 2.0, 0.5);
      const factor = 1 - COAST_VARIATION.amount * 0.5 + nVar * COAST_VARIATION.amount; // 1-amt/2 .. 1+amt/2
      const coastBandLow = dynamicThreshold - CONTINENT.coastWidth * factor;

      if (val <= coastBandLow) {
        const ocean = val / Math.max(coastBandLow, 1e-6);
        height01 = 0.05 + 0.2 * ocean;
        landMaskU8 = 0;
      } else if (val < dynamicThreshold) {
        const t = (val - coastBandLow) / Math.max(1e-6, (dynamicThreshold - coastBandLow));
        height01 = 0.25 + 0.15 * t;
        landMaskU8 = 128;
      } else {
        // Inland elevation driven by sparse mountain peaks (no vertical banding)
        const inlandness = Math.max(0, Math.min(1, (val - dynamicThreshold) / Math.max(1e-6, 1 - dynamicThreshold)));
        const inlandPow = Math.pow(inlandness, 1.05);

        const peakField = peakFieldAt(x, y); // 0..1

        // Base lowland ramp from coast → interior
        const baseLow = 0.33 + 0.24 * inlandPow;
        const hills = inlandHeightAt(x * 1.1, y * 1.1) * 0.12;

        // Mountains formed from peaks; amplitude grows inland
        const mountainAmp = 0.60 * Math.pow(inlandPow, 1.10);
        height01 = baseLow + hills + mountainAmp * peakField;
        height01 = Math.min(1, height01);
        landMaskU8 = 255;
      }

      const hU8 = Math.max(0, Math.min(255, Math.round(height01 * 255)));
      heightRow[x] = hU8;
      landRow[x] = landMaskU8;
    }

    heightStream.write(heightRow);
    landStream.write(landRow);

    if (y % 200 === 0) console.log(`… ${((y / HEIGHT) * 100) | 0}%`);
  }

  heightStream.end();
  landStream.end();

  let closed = 0;
  const done = () => { if (++closed === 2) { console.timeEnd("done"); resolve(); } };
  const err = (e: unknown) => reject(e);
  heightStream.on("close", () => {
    console.log("✓ Saved:", path.join(outDir, meta.files.heightBin));
    done();
  });
  landStream.on("close", () => {
    console.log("✓ Saved:", path.join(outDir, meta.files.landMaskBin));
    done();
  });
  heightStream.on("error", err);
  landStream.on("error", err);
  });
}
