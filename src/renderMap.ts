import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { generateHTML, generateHTMLFromTerrain } from "./modules/worldmap/worldMap";
import { World } from "./modules/worldgen/types/world";
import { WorldGenConfig } from "./modules/worldgen/config/worldgen.config";

const dataDir = join(process.cwd(), "data");
const worldPath = join(dataDir, "world.json");

// Đọc world.json, nếu không có thì dùng world rỗng (không overlay)
let world: World;
try {
  const raw = readFileSync(worldPath, "utf8");
  world = JSON.parse(raw);
} catch {
  world = { seed: 0, continents: [] } as World;
}

// Đảm bảo thư mục tồn tại
mkdirSync(dataDir, { recursive: true });

// Thử đọc dữ liệu địa hình nếu có, để vẽ theo địa hình đã sinh
const terrainMetaPath = join(dataDir, "terrain.meta.json");
let usedTerrain = false;
try {
  const metaRaw = readFileSync(terrainMetaPath, "utf8");
  const meta = JSON.parse(metaRaw) as {
    width: number; height: number; files: { heightBin: string; landMaskBin: string };
  };
  const heightBuf = readFileSync(join(dataDir, meta.files.heightBin));
  const landBuf = readFileSync(join(dataDir, meta.files.landMaskBin));

  // Downsample để HTML nhẹ hơn (mặc định giảm 5 lần, trong khoảng 4-6)
  const factor = 5; // có thể đổi 4..6 tuỳ nhu cầu
  const srcW = meta.width, srcH = meta.height;
  const width = Math.max(1, Math.floor(srcW / factor));
  const height = Math.max(1, Math.floor(srcH / factor));

  const heightDown = new Uint8Array(width * height);
  const landDown = new Uint8Array(width * height);
  // Box-filter average to avoid vertical banding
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
          sumH += heightBuf[idx];
          const lm = landBuf[idx];
          if (lm >= 200) cntLand++;
          else if (lm >= 100) cntCoast++;
          else cntLand0++;
          count++;
        }
      }
      const dIdx = y * width + x;
      heightDown[dIdx] = Math.round(sumH / Math.max(1, count));
      if (cntLand > cntCoast && cntLand > cntLand0) landDown[dIdx] = 255;
      else if (cntCoast > cntLand0) landDown[dIdx] = 128;
      else landDown[dIdx] = 0;
    }
  }

  // Write binary buffers to files and reference from HTML to avoid huge inline base64
  const hFile = "worldmap.height.u8.bin";
  const lFile = "worldmap.land.u8.bin";
  writeFileSync(join(dataDir, hFile), Buffer.from(heightDown));
  writeFileSync(join(dataDir, lFile), Buffer.from(landDown));

  // Pre-color RGBA buffer for instant render using the same biome mapping
  // as the browser path for parity.
  const rgba = new Uint8ClampedArray(width * height * 4);
  const setPx = (idx: number, rgb: [number, number, number]) => {
    const o = idx * 4;
    rgba[o] = rgb[0]; rgba[o + 1] = rgb[1]; rgba[o + 2] = rgb[2]; rgba[o + 3] = 255;
  };

  // === Noise helpers (match worldMap.ts inline script) ===
  const w_smoothstep = (t:number)=>t*t*(3-2*t);
  const w_lerp = (a:number,b:number,t:number)=>a+(b-a)*t;
  const w_hash2 = (x:number,y:number,seed:number)=>{
    let h = x|0; h=(h+0x7ed55d16+(h<<12))|0; h=(h^0xc761c23c^(h>>>19))|0; h=(h+0x165667b1+(h<<5))|0;
    h=(h+y+(h<<16))|0; h=(h^0xd3a2646c^(h>>>9))|0; h=(h+0xfd7046c5+(h<<3))|0; h=(h^0xb55a4f09^(h>>>16))|0; h^=seed|0;
    return ((h>>>0)%1024)/1024;
  };
  const w_valueNoise2D = (x:number,y:number,seed:number)=>{
    const xi=Math.floor(x), yi=Math.floor(y);
    const xf=x-xi, yf=y-yi;
    const v00=w_hash2(xi,yi,seed), v10=w_hash2(xi+1,yi,seed), v01=w_hash2(xi,yi+1,seed), v11=w_hash2(xi+1,yi+1,seed);
    const u=w_smoothstep(xf), v=w_smoothstep(yf);
    const i1=w_lerp(v00,v10,u), i2=w_lerp(v01,v11,u);
    return w_lerp(i1,i2,v);
  };
  const fbm2 = (x:number,y:number,seed:number,oct:number,lac:number,g:number)=>{
    let a=0.5,f=1.0,s=0,n=0; for(let i=0;i<oct;i++){ s+=a*w_valueNoise2D(x*f,y*f,seed+i*1013); n+=a; a*=g; f*=lac; } return s/(n||1);
  };
  const rSeed = (typeof (world as any).seed === 'number' ? (world as any).seed : 12345) | 0;
  const rot2 = (x:number,y:number,a:number)=>{ const c=Math.cos(a), s=Math.sin(a); return [x*c - y*s, x*s + y*c] as [number, number]; };
  const dfbm2 = (x:number,y:number,seed:number,baseFreq:number,oct:number,lac:number,g:number,angle:number,warpFreq:number,warpStrength:number)=>{
    const o1 = seed + 101, o2 = seed + 409, o3 = seed + 811, o4 = seed + 1223;
    const xy = rot2(x,y,angle); let xr=xy[0], yr=xy[1];
    const u1 = fbm2(xr*warpFreq, yr*warpFreq, o1, 2, 2.0, 0.5) - 0.5;
    const v1 = fbm2(xr*warpFreq, yr*warpFreq, o2, 2, 2.0, 0.5) - 0.5;
    const u2 = fbm2((xr+u1*23)*warpFreq*1.6, (yr+v1*23)*warpFreq*1.6, o3, 2, 2.0, 0.5) - 0.5;
    const v2 = fbm2((xr-v1*23)*warpFreq*1.6, (yr+u1*23)*warpFreq*1.6, o4, 2, 2.0, 0.5) - 0.5;
    const dx = (u1 + 0.6*u2) * warpStrength; const dy = (v1 + 0.6*v2) * warpStrength;
    return fbm2((xr+dx)*baseFreq, (yr+dy)*baseFreq, seed, oct, lac, g);
  };

  // Biome palette (C) and id mapping to reproduce browser colors
  const C = {
    oceanDeep:[10,40,120], oceanMid:[25,70,160], oceanShallow:[70,130,200], shelf:[120,170,220],
    coral:[140,220,210], kelp:[40,90,70],
    coast:[205,190,140], beach:[234,220,160], dune:[230,210,140],
    desert:[235,205,140], semiDesert:[220,190,130], badlands:[200,130,90],
    steppe:[178,167,105], savanna:[186,178,94], grassland:[118,168,78],
    shrubland:[140,160,90], plains:[132,172,88],
    forest:[62,120,62], rainforest:[38,108,72], swamp:[56,92,64], mangrove:[70,110,95],
    boreal:[70,110,70], taiga:[84,120,96], tundra:[164,180,160],
    hills:[120,130,90], highland:[148,148,115], rocky:[130,120,105],
    mountain:[198,198,198], alpine:[220,220,220], snow:[240,244,250]
  };
  const BIOME_ID = {
    oceanDeep:0, oceanMid:1, oceanShallow:2, shelf:3, coral:4, kelp:5,
    coast:6, beach:7,
    plains:8, grassland:9, savanna:10, steppe:11,
    forest:12, rainforest:13, swamp:14,
    desert:15, semiDesert:16, badlands:17,
    hills:18, highland:19, mountain:20, snow:21, tundra:22
  };
  const PALETTE: number[][] = [];
  PALETTE[BIOME_ID.oceanDeep] = C.oceanDeep;
  PALETTE[BIOME_ID.oceanMid] = C.oceanMid;
  PALETTE[BIOME_ID.oceanShallow] = C.oceanShallow;
  PALETTE[BIOME_ID.shelf] = C.shelf;
  PALETTE[BIOME_ID.coral] = C.coral;
  PALETTE[BIOME_ID.kelp] = C.kelp;
  PALETTE[BIOME_ID.coast] = C.coast;
  PALETTE[BIOME_ID.beach] = C.beach;
  PALETTE[BIOME_ID.plains] = C.plains;
  PALETTE[BIOME_ID.grassland] = C.grassland;
  PALETTE[BIOME_ID.savanna] = C.savanna;
  PALETTE[BIOME_ID.steppe] = C.steppe;
  PALETTE[BIOME_ID.forest] = C.forest;
  PALETTE[BIOME_ID.rainforest] = C.rainforest;
  PALETTE[BIOME_ID.swamp] = C.swamp;
  PALETTE[BIOME_ID.desert] = C.desert;
  PALETTE[BIOME_ID.semiDesert] = C.semiDesert;
  PALETTE[BIOME_ID.badlands] = C.badlands;
  PALETTE[BIOME_ID.hills] = C.hills;
  PALETTE[BIOME_ID.highland] = C.highland;
  PALETTE[BIOME_ID.mountain] = C.mountain;
  PALETTE[BIOME_ID.snow] = C.snow;
  PALETTE[BIOME_ID.tundra] = C.tundra;

  const temperatureAt = (x:number,y:number)=>{
    const t1 = dfbm2(x, y, rSeed + 331, 0.003, 4, 2.0, 0.55, -0.9, 0.008, 24);
    const t2 = dfbm2(x, y, rSeed + 555, 0.003, 4, 2.0, 0.55, 0.7, 0.007, 18);
    const t3 = dfbm2(x, y, rSeed + 777, 0.003, 4, 2.0, 0.55, 1.3, 0.006, 20);
    let tn = (t1 + t2 + t3) / 3;
    const lat = 1 - (y / height);
    const latCurve = Math.abs(lat - 0.5);
    tn = tn * 0.8 + (1 - latCurve) * 0.2;
    const hInfluence = fbm2(x * 0.002, y * 0.002, rSeed + 999, 2, 2.0, 0.5);
    const t = tn - hInfluence * 0.1;
    return Math.max(0, Math.min(1, t));
  };
  const moistureAt = (x:number,y:number)=>{
    const m1 = dfbm2(x, y, rSeed + 101, 0.004, 4, 2.0, 0.55, 0.5, 0.009, 28);
    const m2 = dfbm2(x, y, rSeed + 202, 0.004, 4, 2.0, 0.55, -0.7, 0.008, 25);
    const m3 = dfbm2(x, y, rSeed + 303, 0.004, 4, 2.0, 0.55, 1.1, 0.01, 22);
    let mo = (m1 + m2 + m3) / 3;
    const ridge = fbm2(x * 0.0012, y * 0.0012, rSeed + 404, 3, 2.0, 0.5);
    const shadow = 1 - ridge * 1.2;
    mo = mo * 0.8 + shadow * 0.2;
    return Math.max(0, Math.min(1, mo));
  };
  const biomeId = (hNorm:number, landMask:number, mo:number, te:number)=>{
    if(landMask < 0.45){
      const t = Math.max(0, Math.min(1, hNorm*3.5));
      if(t < 0.2) return BIOME_ID.oceanDeep;
      if(t < 0.5) return BIOME_ID.oceanMid;
      if(t < 0.8) return BIOME_ID.oceanShallow;
      return BIOME_ID.shelf;
    }
    if(landMask < 0.65){
      if (hNorm < 0.55) {
        if (te > 0.58) return BIOME_ID.coral;
        if (te < 0.42) return BIOME_ID.kelp;
      }
      return hNorm > 0.52 ? BIOME_ID.beach : BIOME_ID.coast;
    }
    if(hNorm > 0.88) return te < 0.45 ? BIOME_ID.snow : BIOME_ID.mountain;
    if(hNorm > 0.78) return BIOME_ID.mountain;
    if(hNorm > 0.68) return BIOME_ID.highland;
    if(hNorm > 0.60) return BIOME_ID.hills;
    if(te < 0.3) {
      if(mo < 0.25) return BIOME_ID.desert;
      if(mo < 0.4) return BIOME_ID.semiDesert;
      return BIOME_ID.steppe;
    }
    if(mo < 0.2) return BIOME_ID.desert;
    if(mo < 0.35) return BIOME_ID.badlands;
    if(mo < 0.45) return BIOME_ID.savanna;
    if(mo < 0.55) return BIOME_ID.grassland;
    if(mo < 0.65) return BIOME_ID.grassland;
    if(mo < 0.75) return BIOME_ID.plains;
    if(mo < 0.85) return BIOME_ID.forest;
    return BIOME_ID.rainforest;
  };

  for (let y=0;y<height;y++){
    for (let x=0;x<width;x++){
      const i = y*width + x;
      const h = heightDown[i]/255;
      const lm = landDown[i]/255;
      const mo = moistureAt(x,y);
      const te = temperatureAt(x,y);
      const id = biomeId(h, lm, mo, te);
      const col = (id>=0 && id<PALETTE.length && PALETTE[id]) ? PALETTE[id] : C.plains;
      setPx(i, col as [number,number,number]);
    }
  }
  const rgbaBase64 = Buffer.from(rgba).toString("base64");

  const html = generateHTMLFromTerrain(world, { width, height, rgbaBase64 } as any);
  writeFileSync(join(dataDir, "worldmap.html"), html, "utf8");
  usedTerrain = true;
} catch (e) {
  // Fallback: nếu chưa có file terrain.* thì render theo noise (cũ)
}

if (!usedTerrain) {
  const html = generateHTML(world);
  writeFileSync(join(dataDir, "worldmap.html"), html, "utf8");
}

console.log("✅ Map generated: data/worldmap.html");
