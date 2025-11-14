import { WorldGenerator } from "./modules/worldgen";
import { writeFileSync, mkdirSync, readFileSync } from "fs";
import { join } from "path";
import { generate as generateTerrain } from "./modules/worldgen/core/WorldGenerator";
import type { TerrainData } from "./modules/worldgen/types/terrain";
import { generateHTMLFromTerrain } from "./modules/worldmap/worldMap";
import { WorldGenConfig } from "./modules/worldgen/config/worldgen.config";

async function main() {
  const seed = 12345;

  // 1) Generate terrain first
  await generateTerrain();

  // 2) Read terrain files
  const dataDir = join(process.cwd(), "data");
  const metaRaw = readFileSync(join(dataDir, "terrain.meta.json"), "utf8");
  const meta = JSON.parse(metaRaw) as {
    width: number; height: number; files: { heightBin: string; landMaskBin: string }
  };
  const heightBuf = readFileSync(join(dataDir, meta.files.heightBin));
  const landBuf = readFileSync(join(dataDir, meta.files.landMaskBin));
  const terrain: TerrainData = {
    width: meta.width,
    height: meta.height,
    heightMap: new Uint8Array(heightBuf),
    land: new Uint8Array(landBuf),
  };

  // 3) Generate world on terrain (1:1 pixel mapping)
  const generator = new WorldGenerator(seed);
  const world = generator.generateFullWorld(terrain);

  // 4) Save world.json
  const outDir = join(process.cwd(), "data");
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, "world.json");
  writeFileSync(jsonPath, JSON.stringify(world, null, 2), "utf8");
  console.log(`World saved to ${jsonPath}`);

  // 5) Output map HTML using downsampled terrain for lighter page size
  const srcW = terrain.width;
  const srcH = terrain.height;
  const factor = 5; // downsample 4–6x is recommended; using 5x by default
  const width = Math.max(1, Math.floor(srcW / factor));
  const height = Math.max(1, Math.floor(srcH / factor));
  const heightDown = new Uint8Array(width * height);
  const landDown = new Uint8Array(width * height);
  // Box-filter average to avoid vertical banding from nearest-neighbor
  for (let y = 0; y < height; y++) {
    const y0 = y * factor;
    const y1 = Math.min(srcH, y0 + factor);
    for (let x = 0; x < width; x++) {
      const x0 = x * factor;
      const x1 = Math.min(srcW, x0 + factor);
      let sumH = 0;
      let cntLand0 = 0, cntCoast = 0, cntLand = 0;
      let count = 0;
      for (let yy = y0; yy < y1; yy++) {
        let idx = yy * srcW + x0;
        for (let xx = x0; xx < x1; xx++, idx++) {
          sumH += terrain.heightMap![idx];
          const lm = terrain.land[idx];
          if (lm >= 200) cntLand++;
          else if (lm >= 100) cntCoast++;
          else cntLand0++;
          count++;
        }
      }
      const dIdx = y * width + x;
      heightDown[dIdx] = Math.round(sumH / Math.max(1, count));
      // majority vote for mask
      if (cntLand > cntCoast && cntLand > cntLand0) landDown[dIdx] = 255;
      else if (cntCoast > cntLand0) landDown[dIdx] = 128;
      else landDown[dIdx] = 0;
    }
  }
  // Persist downsampled buffers instead of inlining
  const hDownFile = "worldmap.height.down.u8.bin";
  const lDownFile = "worldmap.land.down.u8.bin";
  writeFileSync(join(outDir, hDownFile), Buffer.from(heightDown));
  writeFileSync(join(outDir, lDownFile), Buffer.from(landDown));
  const html = generateHTMLFromTerrain(world, { width, height, heightUrl: hDownFile, landUrl: lDownFile } as any);
  writeFileSync(join(outDir, "worldmap.html"), html, "utf8");
  console.log("Map saved to", join(outDir, "worldmap.html"));

  // 6) Also emit a full-resolution per-pixel map (may be heavy)
  const fullHtml = generateHTMLFromTerrain(world, {
    width: srcW,
    height: srcH,
    heightUrl: "terrain.height.u8.bin",
    landUrl: "terrain.landmask.u8.bin",
  } as any);
  writeFileSync(join(outDir, "worldmap_full.html"), fullHtml, "utf8");
  console.log("Full map saved to", join(outDir, "worldmap_full.html"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
