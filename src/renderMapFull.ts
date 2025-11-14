import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { generateHTMLFromTerrain } from "./modules/worldmap/worldMap";
import { World } from "./modules/worldgen/types/world";

// Render full-resolution map (1px = 1 world cell)
// Reads data/world.json and data/terrain.* then writes data/worldmap_full.html

const dataDir = join(process.cwd(), "data");
const worldPath = join(dataDir, "world.json");
const metaPath = join(dataDir, "terrain.meta.json");

// Ensure data folder
mkdirSync(dataDir, { recursive: true });

// Load world (if missing, use empty to avoid overlay errors)
let world: World;
try {
  const raw = readFileSync(worldPath, "utf8");
  world = JSON.parse(raw);
} catch {
  world = { seed: 0, continents: [] } as World;
}

// Load terrain meta + binaries
const metaRaw = readFileSync(metaPath, "utf8");
const meta = JSON.parse(metaRaw) as {
  width: number; height: number; files: { heightBin: string; landMaskBin: string }
};
const heightBuf = readFileSync(join(dataDir, meta.files.heightBin));
const landBuf = readFileSync(join(dataDir, meta.files.landMaskBin));

// 1:1 resolution (no downsample)
const width = meta.width;
const height = meta.height;
const heightB64 = Buffer.from(heightBuf).toString("base64");
const landB64 = Buffer.from(landBuf).toString("base64");

const html = generateHTMLFromTerrain(world, { width, height, heightUrl: meta.files.heightBin, landUrl: meta.files.landMaskBin } as any);
const outPath = join(dataDir, "worldmap_full.html");
writeFileSync(outPath, html, "utf8");

console.log("✅ Full-resolution map generated:", outPath);
