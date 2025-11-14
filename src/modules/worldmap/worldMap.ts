// modules/worldmap/worldMap.ts
import { World } from "../worldgen/types/world";
import { WorldGenConfig } from "../worldgen/config/worldgen.config";

/**
 * Single-pipeline renderer (Canvas only)
 * - Đồng bộ noise & continent mask theo WorldGenConfig
 * - Biome mapping nhất quán
 * - Overlay Region / Group / Location
 */

type RGB = { r: number; g: number; b: number };
const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
const rgbToHex = (c: RGB) => `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`;

/** ===== Noise core (deterministic value noise + FBM) ===== */
function hash2(x: number, y: number, seed: number) {
  let h = x | 0;
  h = (h + 0x7ed55d16 + (h << 12)) | 0;
  h = (h ^ 0xc761c23c ^ (h >>> 19)) | 0;
  h = (h + 0x165667b1 + (h << 5)) | 0;
  h = (h + y + (h << 16)) | 0;
  h = (h ^ 0xd3a2646c ^ (h >>> 9)) | 0;
  h = (h + 0xfd7046c5 + (h << 3)) | 0;
  h = (h ^ 0xb55a4f09 ^ (h >>> 16)) | 0;
  h ^= seed | 0;
  return ((h >>> 0) % 1024) / 1024;
}
const smoothstep = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function valueNoise2D(x: number, y: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const v00 = hash2(xi, yi, seed);
  const v10 = hash2(xi + 1, yi, seed);
  const v01 = hash2(xi, yi + 1, seed);
  const v11 = hash2(xi + 1, yi + 1, seed);
  const u = smoothstep(xf), v = smoothstep(yf);
  const i1 = lerp(v00, v10, u);
  const i2 = lerp(v01, v11, u);
  return lerp(i1, i2, v);
}

function fbm2D(
  x: number, y: number,
  seed: number,
  octaves: number,
  lacunarity: number,
  gain: number
) {
  let amp = 0.5, freq = 1.0, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + i * 1013);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / (norm || 1);
}

/** ===== Continent mask with radial bias + warp ===== */
function continentMask(
  x: number, y: number,
  width: number, height: number,
  seed: number
) {
  const c = WorldGenConfig.continentNoise;
  const baseFreq = c.frequency;
  const warpFreq = c.warpFrequency ?? baseFreq * 3;
  const warpStr = c.warpStrength ?? 0;

  // warp positions (domain warp)
  const wx = x + (fbm2D(x * warpFreq, y * warpFreq, seed + 9001, 2, 2.0, 0.5) - 0.5) * warpStr;
  const wy = y + (fbm2D(x * warpFreq, y * warpFreq, seed + 1337, 2, 2.0, 0.5) - 0.5) * warpStr;

  // fbm for continent shape
  let v = fbm2D(wx * baseFreq, wy * baseFreq, seed + 42, c.octaves, c.lacunarity, c.gain);

  // radial bias để ưu tiên đất ở giữa bản đồ
  const cx = width * 0.5, cy = height * 0.5;
  const dx = (x - cx) / cx, dy = (y - cy) / cy; // normalize [-1,1]
  const dist = Math.sqrt(dx * dx + dy * dy);    // 0..~1.4
  const radialBias = c.radialBias ?? 0.35;      // càng lớn càng dồn đất vào giữa
  v += (1 - dist) * radialBias * 0.5;

  // coast soften band
  const t = c.threshold;
  const band = c.coastWidth;
  const edge = (v - t) / Math.max(1e-6, band); // normalize around threshold
  return smoothstep(Math.max(0, Math.min(1, edge * 0.5 + 0.5))); // 0..1, mượt hơn
}

/** ===== Elevation & Moisture ===== */
function elevationAt(x: number, y: number, seed: number) {
  const n = WorldGenConfig.noise;
  const e = fbm2D(x * n.frequency, y * n.frequency, seed, n.octaves, n.lacunarity, n.gain);
  return e; // 0..1
}
function moistureAt(x: number, y: number, seed: number) {
  const m = WorldGenConfig.moistureNoise;
  return fbm2D(x * m.frequency, y * m.frequency, seed + 777, m.octaves, m.lacunarity, m.gain); // 0..1
}

/** ===== Biome mapping (đồng bộ 1 nơi) ===== */
function biomeKind(e: number, mo: number, landMask: number) {
  // landMask: 0 (biển) → 1 (đất)
  if (landMask < 0.5) {
    // biển + bờ
    if (landMask > 0.42) return "coast";
    return "ocean";
  }

  // Đất: phân theo elevation & moisture
  if (e > 0.78) return mo > 0.7 ? "snow" : "mountain";
  if (e > 0.65) return "highland";
  if (e > 0.55) return "hills";

  // mid / lowlands theo moisture
  if (e > 0.5) {
    if (mo > 0.75) return "swamp";
    if (mo > 0.6) return "rainforest";
    if (mo < 0.25) return "desert";
    if (mo < 0.4) return "steppe";
    return "savanna";
  }

  // đồng bằng
  if (mo > 0.65) return "forest";
  if (mo > 0.45) return "grassland";
  if (mo > 0.3) return "plains";
  return "badlands";
}

function elevationColorBand(kind: string): RGB {
  switch (kind) {
    case "ocean": return { r: 20, g: 60, b: 140 };
    case "coast": return { r: 194, g: 178, b: 128 };
    case "beach": return { r: 220, g: 210, b: 150 };
    case "plains": return { r: 130, g: 170, b: 80 };
    case "grassland": return { r: 110, g: 160, b: 70 };
    case "savanna": return { r: 180, g: 170, b: 80 };
    case "steppe": return { r: 160, g: 150, b: 90 };
    case "forest": return { r: 60, g: 120, b: 60 };
    case "rainforest": return { r: 40, g: 110, b: 70 };
    case "swamp": return { r: 50, g: 90, b: 60 };
    case "desert": return { r: 210, g: 190, b: 120 };
    case "badlands": return { r: 190, g: 120, b: 80 };
    case "hills": return { r: 120, g: 130, b: 80 };
    case "highland": return { r: 140, g: 140, b: 110 };
    case "mountain": return { r: 200, g: 200, b: 200 };
    case "snow": return { r: 235, g: 235, b: 245 };
    case "tundra": return { r: 180, g: 190, b: 170 };
    default: return { r: 80, g: 150, b: 60 };
  }
}

/** ===== Public API: generate HTML with Canvas renderer ===== */
export function generateHTML(world: World): string {
  const width = WorldGenConfig.coordinateRange.x.max - WorldGenConfig.coordinateRange.x.min;
  const height = WorldGenConfig.coordinateRange.y.max - WorldGenConfig.coordinateRange.y.min;

  const seed = 12345; // có thể đưa ra config nếu cần

  return `<!doctype html>
<html lang="vi"><head><meta charset="UTF-8" />
<title>World Map</title>
<style>
  body { margin: 0; background: #111; color: #ddd; font-family: system-ui, sans-serif; }
  .wrap { display:flex; gap:16px; align-items:flex-start; padding: 12px; }
  canvas { image-rendering: auto; box-shadow: 0 2px 12px rgba(0,0,0,0.5) }
  .panel { background:#1b1b1b; border:1px solid #333; padding:8px 12px; border-radius: 8px; }
  .legend { line-height: 1.4; font-size: 14px; }
  .badge { display:inline-block; width:14px; height:14px; vertical-align:middle; margin-right:6px; border-radius:4px; }
  .row { margin:4px 0; }
</style>
</head>
<body>
  <div class="wrap">
    <canvas id="map" width="${width}" height="${height}"></canvas>
    <div class="panel legend">
      <div class="row"><span class="badge" style="background:#143c8c"></span>Ocean</div>
      <div class="row"><span class="badge" style="background:#c2b280"></span>Coast</div>
      <div class="row"><span class="badge" style="background:#dcd296"></span>Beach</div>
      <div class="row"><span class="badge" style="background:#6ea850"></span>Plains/Grassland</div>
      <div class="row"><span class="badge" style="background:#9c9550"></span>Savanna/Steppe</div>
      <div class="row"><span class="badge" style="background:#3c7840"></span>Forest/Rainforest/Swamp</div>
      <div class="row"><span class="badge" style="background:#d2be78"></span>Desert</div>
      <div class="row"><span class="badge" style="background:#be7850"></span>Badlands</div>
      <div class="row"><span class="badge" style="background:#7a8450"></span>Hills/Highland</div>
      <div class="row"><span class="badge" style="background:#d9d9d9"></span>Mountain/Snow</div>
      <hr/>
      <div class="small">Elevation bands (h):</div>
      <div class="row small"><span class="badge" style="background:#0a2880"></span>Deep ocean (h ≲ 0.15)</div>
      <div class="row small"><span class="badge" style="background:#1b46a0"></span>Mid ocean (0.15–0.35)</div>
      <div class="row small"><span class="badge" style="background:#4784c8"></span>Shelf / shallow (0.35–t)</div>
      <div class="row small"><span class="badge" style="background:#cdbf92"></span>Coastline (≈ t − Δ)</div>
      <div class="row small"><span class="badge" style="background:#7aa85a"></span>Lowlands (h &lt; 0.60)</div>
      <div class="row small"><span class="badge" style="background:#7f835e"></span>Hills (0.60–0.68)</div>
      <div class="row small"><span class="badge" style="background:#949473"></span>Highland (0.68–0.78)</div>
      <div class="row small"><span class="badge" style="background:#c8c8c8"></span>Mountain (0.78–0.88)</div>
      <div class="row small"><span class="badge" style="background:#f0f4fa"></span>Alpine / Snow (≥ 0.88)</div>
      <hr/>
      <div>Vòng tròn lớn: Region</div>
      <div>Vòng tròn nhỏ: Location Group</div>
      <div>Chấm: Location</div>
    </div>
  </div>
<script type="module">
  const world = ${JSON.stringify(world)};
  const width = ${width};
  const height = ${height};
  const seed = ${seed};

  // rotate coordinates to break axis alignment
  function rot(x, y, angleRad){
    const c = Math.cos(angleRad), s = Math.sin(angleRad);
    return [x*c - y*s, x*s + y*c];
  }

  // small domain warp (direction-agnostic)
  function domainWarp(x, y, seed, freq, amp){
    // 2 fbm channels làm "gió" xoáy bề mặt
    const wx = (fbm2D(x*freq, y*freq, seed+3001, 2, 2.0, 0.5) - 0.5) * amp;
    const wy = (fbm2D(x*freq, y*freq, seed+7001, 2, 2.0, 0.5) - 0.5) * amp;
    return [x + wx, y + wy];
  }


  // ==== Copy nhỏ các hàm đã khai báo phía trên (độc lập trong browser) ====
  const smoothstep = ${smoothstep.toString()};
  const lerp = ${lerp.toString()};
  const hash2 = ${hash2.toString()};
  const valueNoise2D = ${valueNoise2D.toString()};
  const fbm2D = ${fbm2D.toString()};

  const CFG = ${JSON.stringify(WorldGenConfig)};

  function continentMaskJS(x,y){
    const c = CFG.continentNoise;
    const baseFreq = c.frequency;
    const warpFreq = (c.warpFrequency ?? baseFreq*3);
    const warpStr = (c.warpStrength ?? 0);

    const wx = x + (fbm2D(x*warpFreq, y*warpFreq, seed+9001, 2, 2.0, 0.5) - 0.5) * warpStr;
    const wy = y + (fbm2D(x*warpFreq, y*warpFreq, seed+1337, 2, 2.0, 0.5) - 0.5) * warpStr;

    let v = fbm2D(wx*baseFreq, wy*baseFreq, seed+42, c.octaves, c.lacunarity, c.gain);

    const cx = width*0.5, cy = height*0.5;
    const dx = (x - cx) / cx, dy = (y - cy) / cy;
    const dist = Math.sqrt(dx*dx + dy*dy);
    const radialBias = (c.radialBias ?? 0.35);
    v += (1 - dist) * radialBias * 0.5;

    const t = c.threshold, band = c.coastWidth;
    const edge = (v - t) / Math.max(1e-6, band);
    return smoothstep(Math.max(0, Math.min(1, edge*0.5 + 0.5)));
  }

  function elevationAtJS(x, y){
    const n = CFG.noise;
    // xoay domain ~34° để phá hướng; rồi warp nhẹ để uốn cong
    const [xr, yr] = rot(x, y, 0.6);
    const [xw, yw] = domainWarp(xr, yr, seed+11, 0.01, 25); // freq nhỏ, biên độ vừa
    return fbm2D(xw*n.frequency, yw*n.frequency, seed, n.octaves, n.lacunarity, n.gain);
  }

  function moistureAtJS(x, y){
    const m = CFG.moistureNoise;
    // xoay domain khác góc; warp nhẹ hơn để giữ gradient ẩm hợp lý
    const [xr, yr] = rot(x, y, -1.1);
    const [xw, yw] = domainWarp(xr, yr, seed+29, 0.008, 18);
    return fbm2D(xw*m.frequency, yw*m.frequency, seed+777, m.octaves, m.lacunarity, m.gain);
  }

  function biomeKindJS(e, mo, landMask){
    if(landMask < 0.5){
      if(landMask > 0.42) return "coast";
      return "ocean";
    }
    if(e > 0.78) return mo > 0.7 ? "snow" : "mountain";
    if(e > 0.65) return "highland";
    if(e > 0.55) return "hills";
    if(e > 0.5){
      if(mo > 0.75) return "swamp";
      if(mo > 0.6) return "rainforest";
      if(mo < 0.25) return "desert";
      if(mo < 0.4) return "steppe";
      return "savanna";
    }
    if(mo > 0.65) return "forest";
    if(mo > 0.45) return "grassland";
    if(mo > 0.3) return "plains";
    return "badlands";
  }

  function elevationColorBandJS(kind){
    const m = {
      ocean:[20,60,140], coast:[194,178,128], beach:[220,210,150],
      plains:[130,170,80], grassland:[110,160,70],
      savanna:[180,170,80], steppe:[160,150,90],
      forest:[60,120,60], rainforest:[40,110,70], swamp:[50,90,60],
      desert:[210,190,120], badlands:[190,120,80],
      hills:[120,130,80], highland:[140,140,110],
      mountain:[200,200,200], snow:[235,235,245], tundra:[180,190,170]
    };
    return m[kind] ?? [80,150,60];
  }

  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  const img = ctx.createImageData(width, height);
  const data = img.data;

  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++){
      const mask = continentMaskJS(x,y);
      const e = elevationAtJS(x,y);
      const mo = moistureAtJS(x,y);
      const kind = biomeKindJS(e, mo, mask);
      const [r,g,b] = elevationColorBandJS(kind);
      const idx = (y*width + x)*4;
      data[idx] = r; data[idx+1] = g; data[idx+2] = b; data[idx+3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // === Overlay Region / Group / Location ===
  // Vẽ vòng tròn mềm mờ cho trực quan
  function circle(x, y, r, stroke, fill, sw=1){
    ctx.save();
    if(fill){ ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill(); }
    if(stroke){ ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.stroke(); }
    ctx.restore();
  }

  for(const continent of world.continents){
    for(const region of continent.regions){
      circle(region.center.x, region.center.y, region.radius, "rgba(255,255,255,0.35)", "rgba(255,255,255,0.06)", 1);
      for(const g of region.locationGroups){
        circle(g.center.x, g.center.y, g.radius, "rgba(255,255,0,0.45)", "rgba(255,255,0,0.07)", 0.5);
        for(const loc of g.locations){
          ctx.fillStyle = "#000";
          circle(loc.coord.x, loc.coord.y, 2, "#fff", "#000", 0.5);
        }
      }
    }
  }
</script>
</body></html>`;
}

/**
 * Terrain-driven renderer: vẽ theo dữ liệu địa hình đã sinh (height/landmask, Uint8)
 * - Nhận mảng Uint8 đã downsample về kích thước canvas
 * - Tô màu theo height + landmask (ocean/coast/land)
 */
export function generateHTMLFromTerrain(
  world: World,
  data: { width: number; height: number; heightBase64?: string; landBase64?: string; heightUrl?: string; landUrl?: string; rgbaBase64?: string }
): string {
  const width = data.width;
  const height = data.height;
  const wx = WorldGenConfig.coordinateRange.x;
  const wy = WorldGenConfig.coordinateRange.y;
  const worldW = wx.max - wx.min;
  const worldH = wy.max - wy.min;
  const scaleX = width / Math.max(1, worldW);
  const scaleY = height / Math.max(1, worldH);
  const avgScale = (scaleX + scaleY) * 0.5;

  return `<!doctype html>
<html lang="vi"><head><meta charset="UTF-8" />
<title>World Map (Terrain)</title>
<style>
  body { margin: 0; background: #111; color: #ddd; font-family: system-ui, sans-serif; }
  .wrap { display:flex; gap:16px; align-items:flex-start; padding: 12px; }
  canvas { image-rendering: auto; box-shadow: 0 2px 12px rgba(0,0,0,0.5) }
  .panel { background:#1b1b1b; border:1px solid #333; padding:8px 12px; border-radius: 8px; }
  .legend { line-height: 1.4; font-size: 14px; }
  .badge { display:inline-block; width:14px; height:14px; vertical-align:middle; margin-right:6px; border-radius:4px; }
  .row { margin:4px 0; }
  .muted { color:#aaa; font-size:12px; }
  .pad { margin-top:6px; }
  hr { border:none; border-top:1px solid #333; margin:8px 0; }
  a { color:#8bc3ff; text-decoration:none; }
  a:hover { text-decoration:underline; }
  .mono { font-family: ui-monospace, Menlo, Consolas, monospace; }
  .nowrap { white-space: nowrap; }
  .small { font-size: 12px; }
</style>
</head>
<body>
  <div class="wrap">
    <canvas id="map" width="${width}" height="${height}"></canvas>
    <div class="panel legend">
      <div class="row"><span class="badge" style="background:#0a2880"></span>Ocean (deep)</div>
      <div class="row"><span class="badge" style="background:#1b46a0"></span>Ocean (mid)</div>
      <div class="row"><span class="badge" style="background:#4784c8"></span>Ocean (shallow/shelf)</div>
      <div class="row"><span class="badge" style="background:#8cdcd2"></span>Coral reef (warm, nearshore)</div>
      <div class="row"><span class="badge" style="background:#285a46"></span>Kelp forest (cold, nearshore)</div>
      <div class="row"><span class="badge" style="background:#cdbf92"></span>Coast / Beach / Mangrove</div>
      <div class="row"><span class="badge" style="background:#ebcd8c"></span>Desert (sandy)</div>
      <div class="row"><span class="badge" style="background:#dcbe82"></span>Semi-Desert</div>
      <div class="row"><span class="badge" style="background:#c8825a"></span>Badlands (đỏ cam)</div>
      <div class="row"><span class="badge" style="background:#7aa85a"></span>Plains / Grassland / Shrubland</div>
      <div class="row"><span class="badge" style="background:#3e783e"></span>Forest / Rainforest / Swamp</div>
      <div class="row"><span class="badge" style="background:#7f835e"></span>Hills / Highland / Rocky</div>
      <div class="row"><span class="badge" style="background:#c8c8c8"></span>Mountain / Alpine / Snow / Tundra</div>
      <hr/>
      <div class="small">Elevation bands (h):</div>
      <div class="row small"><span class="badge" style="background:#0a2880"></span>Deep ocean (h ≲ 0.15)</div>
      <div class="row small"><span class="badge" style="background:#1b46a0"></span>Mid ocean (0.15–0.35)</div>
      <div class="row small"><span class="badge" style="background:#4784c8"></span>Shelf / shallow (0.35–t)</div>
      <div class="row small"><span class="badge" style="background:#cdbf92"></span>Coastline (≈ t − Δ)</div>
      <div class="row small"><span class="badge" style="background:#7aa85a"></span>Lowlands (h &lt; 0.60)</div>
      <div class="row small"><span class="badge" style="background:#7f835e"></span>Hills (0.60–0.68)</div>
      <div class="row small"><span class="badge" style="background:#949473"></span>Highland (0.68–0.78)</div>
      <div class="row small"><span class="badge" style="background:#c8c8c8"></span>Mountain (0.78–0.88)</div>
      <div class="row small"><span class="badge" style="background:#f0f4fa"></span>Alpine / Snow (≥ 0.88)</div>
      <hr/>
      <div class="small">Overlay:</div>
      <div class="row small"><span class="badge" style="background:#fff"></span>Region (vòng lớn, viền trắng)</div>
      <div class="row small"><span class="badge" style="background:#ff0"></span>Location Group (vòng nhỏ, vàng)</div>
      <div class="row small"><span class="badge" style="background:#000"></span>Location (chấm đen viền trắng)</div>
      <div class="pad muted small mono nowrap">Source: terrain.height/landmask (uint8)</div>
    </div>
  </div>
<script>
  const world = ${JSON.stringify(world)};
  const width = ${width};
  const height = ${height};
  const heightB64 = ${JSON.stringify((data as any).heightBase64 ?? "")};
  const landB64 = ${JSON.stringify((data as any).landBase64 ?? "")};
  const heightUrl = ${JSON.stringify((data as any).heightUrl ?? "")};
  const landUrl = ${JSON.stringify((data as any).landUrl ?? "")};
  const rgbaB64 = ${JSON.stringify((data as any).rgbaBase64 ?? "")};

  // Minimal, local helpers (prefixed) to avoid collisions/extensions
  function w_smoothstep(t){ return t*t*(3-2*t); }
  function w_lerp(a,b,t){ return a + (b-a)*t; }
  function w_hash2(x,y,seed){
    let h = x|0; h=(h+0x7ed55d16+(h<<12))|0; h=(h^0xc761c23c^(h>>>19))|0; h=(h+0x165667b1+(h<<5))|0;
    h=(h+y+(h<<16))|0; h=(h^0xd3a2646c^(h>>>9))|0; h=(h+0xfd7046c5+(h<<3))|0; h=(h^0xb55a4f09^(h>>>16))|0; h^=seed|0;
    return ((h>>>0)%1024)/1024;
  }
  function w_valueNoise2D(x,y,seed){
    const xi=Math.floor(x), yi=Math.floor(y);
    const xf=x-xi, yf=y-yi;
    const v00=w_hash2(xi,yi,seed), v10=w_hash2(xi+1,yi,seed), v01=w_hash2(xi,yi+1,seed), v11=w_hash2(xi+1,yi+1,seed);
    const u=w_smoothstep(xf), v=w_smoothstep(yf);
    const i1=w_lerp(v00,v10,u), i2=w_lerp(v01,v11,u);
    return w_lerp(i1,i2,v);
  }

  function b64ToU8(b64){
    const bin = atob(b64);
    const len = bin.length;
    const out = new Uint8Array(len);
    for(let i=0;i<len;i++) out[i] = bin.charCodeAt(i) & 0xff;
    return out;
  }

  // Color helpers
  function mixColor(c1,c2,t){ return [
    Math.round(w_lerp(c1[0], c2[0], t)),
    Math.round(w_lerp(c1[1], c2[1], t)),
    Math.round(w_lerp(c1[2], c2[2], t)),
  ]; }

  // Ocean gradient (deep→shallow)
  const OCEAN_DEEP = [10,40,120];
  const OCEAN_SHALLOW = [60,100,180];
  // Land elevation bands
  const LAND_LOW = [110,160,70];
  const LAND_MID = [160,150,90];
  const LAND_HIGH = [140,140,110];
  const LAND_MOUNTAIN = [200,200,200];
  const LAND_SNOW = [235,235,245];

  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  const img = ctx.createImageData(width, height);
  const dataArr = img.data;

  // Fast path: pre-colored RGBA is embedded. Draw instantly and skip heavy compute/fetch.
  if (rgbaB64) {
    function b64ToU8Fast(b64){
      const bin = atob(b64);
      const len = bin.length;
      const out = new Uint8ClampedArray(len);
      for(let i=0;i<len;i++) out[i] = bin.charCodeAt(i) & 0xff;
      return out;
    }
    const rgba = b64ToU8Fast(rgbaB64);
    // guard: expected size
    if (rgba.length === width*height*4) {
      const id = new ImageData(rgba, width, height);
      ctx.putImageData(id, 0, 0);
    }
  }

  async function loadArrays(){
    if (heightB64 && landB64){
      return { H: b64ToU8(heightB64), L: b64ToU8(landB64) };
    }
    try {
      const [rh, rl] = await Promise.all([
        fetch(heightUrl).then(r => { if(!r.ok) throw new Error("height fetch"); return r.arrayBuffer(); }).then(ab => new Uint8Array(ab)),
        fetch(landUrl).then(r => { if(!r.ok) throw new Error("land fetch"); return r.arrayBuffer(); }).then(ab => new Uint8Array(ab)),
      ]);
      return { H: rh, L: rl };
    } catch (e) {
      console.error("Failed to fetch terrain buffers", e);
      // draw error message (avoid TS-only syntax in inline script)
      const cv = document.getElementById('map');
      const ctx = cv && cv.getContext ? cv.getContext('2d') : null;
      if (ctx) {
        ctx.clearRect(0,0,width,height);
        ctx.fillStyle = '#222'; ctx.fillRect(0,0,width,height);
        ctx.fillStyle = '#f55'; ctx.font = '16px monospace';
        ctx.fillText('Failed to load terrain buffers. Run via npm run map:serve', 12, 24);
      }
      throw e;
    }
  }

  // classification buffer for segmentation
  const N = width*height;

  // Biome palette (đa dạng hơn)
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

  // Simple deterministic moisture/temperature with strong rotation + 2D domain warp
  function fbm2(x,y,seed,oct,lac,g){
    let a=0.5,f=1.0,s=0,n=0;for(let i=0;i<oct;i++){s+=a*w_valueNoise2D(x*f,y*f,seed+i*1013);n+=a;a*=g;f*=lac;}return s/(n||1);
  }
  const rSeed = (world && typeof world.seed==='number'? world.seed: 12345) | 0;
  function rot2(x,y,a){ const c=Math.cos(a), s=Math.sin(a); return [x*c - y*s, x*s + y*c]; }
  function dfbm2(x,y,seed,baseFreq,oct,lac,g,angle,warpFreq,warpStrength){
    const o1 = seed + 101, o2 = seed + 409, o3 = seed + 811, o4 = seed + 1223;
    let [xr,yr] = rot2(x,y,angle);
    // first warp vector
    const u1 = fbm2(xr*warpFreq, yr*warpFreq, o1, 2, 2.0, 0.5) - 0.5;
    const v1 = fbm2(xr*warpFreq, yr*warpFreq, o2, 2, 2.0, 0.5) - 0.5;
    // nested warp
    const u2 = fbm2((xr+u1*23)*warpFreq*1.6, (yr+v1*23)*warpFreq*1.6, o3, 2, 2.0, 0.5) - 0.5;
    const v2 = fbm2((xr-v1*23)*warpFreq*1.6, (yr+u1*23)*warpFreq*1.6, o4, 2, 2.0, 0.5) - 0.5;
    const dx = (u1 + 0.6*u2) * warpStrength;
    const dy = (v1 + 0.6*v2) * warpStrength;
    return fbm2((xr+dx)*baseFreq, (yr+dy)*baseFreq, seed, oct, lac, g);
  }

  // ==== Region segmentation helpers (on downsampled canvas) ====
  // Map biome id to palette index
  const BIOME_ID = {
    oceanDeep:0, oceanMid:1, oceanShallow:2, shelf:3, coral:4, kelp:5,
    coast:6, beach:7,
    plains:8, grassland:9, savanna:10, steppe:11,
    forest:12, rainforest:13, swamp:14,
    desert:15, semiDesert:16, badlands:17,
    hills:18, highland:19, mountain:20, snow:21, tundra:22
  };
  const PALETTE = [];
  // fill palette to mirror colors in C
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

  function biomeId(hNorm, landMask, mo, te){
    if(landMask < 0.45){
      const t = Math.max(0, Math.min(1, hNorm*3.5));
      if(t < 0.2) return BIOME_ID.oceanDeep;
      if(t < 0.5) return BIOME_ID.oceanMid;
      if(t < 0.8) return BIOME_ID.oceanShallow;
      return BIOME_ID.shelf;
    }
    if(landMask < 0.65){
      // warm shallow nearshore → coral; cold shallow nearshore → kelp
      if (hNorm < 0.55) {
        if (te > 0.58) return BIOME_ID.coral;
        if (te < 0.42) return BIOME_ID.kelp;
      }
      return hNorm > 0.52 ? BIOME_ID.beach : BIOME_ID.coast;
    }
    if(hNorm > 0.88) return te < 0.45 ? BIOME_ID.snow : BIOME_ID.mountain; // alpine/snow
    if(hNorm > 0.78) return BIOME_ID.mountain;
    if(hNorm > 0.68) return BIOME_ID.highland;
    if(hNorm > 0.60) return BIOME_ID.hills;
    if(te < 0.3){
      if(mo < 0.25) return BIOME_ID.desert;
      if(mo < 0.4) return BIOME_ID.semiDesert;
      return BIOME_ID.steppe;
    }
    if(mo < 0.2) return BIOME_ID.desert;
    if(mo < 0.35) return BIOME_ID.badlands;
    if(mo < 0.45) return BIOME_ID.savanna;
    if(mo < 0.55) return BIOME_ID.grassland;
    if(mo < 0.65) return BIOME_ID.shrubland ?? BIOME_ID.grassland;
    if(mo < 0.75) return BIOME_ID.plains;
    if(mo < 0.85) return BIOME_ID.forest;
    return BIOME_ID.rainforest;
  }
  function temperatureAt(x, y) {
    // Gộp nhiều hướng để phá dải chéo
    const t1 = dfbm2(x, y, rSeed + 331, 0.003, 4, 2.0, 0.55, -0.9, 0.008, 24);
    const t2 = dfbm2(x, y, rSeed + 555, 0.003, 4, 2.0, 0.55, 0.7, 0.007, 18);
    const t3 = dfbm2(x, y, rSeed + 777, 0.003, 4, 2.0, 0.55, 1.3, 0.006, 20);
    let tn = (t1 + t2 + t3) / 3;

    // Gradient nhẹ theo vĩ độ để giữ cảm giác “xích đạo”
    const lat = 1 - (y / height);
    const latCurve = Math.abs(lat - 0.5);
    tn = tn * 0.8 + (1 - latCurve) * 0.2;

    // Lạnh dần theo độ cao (dựa noise địa hình)
    const hInfluence = fbm2(x * 0.002, y * 0.002, rSeed + 999, 2, 2.0, 0.5);
    const t = tn - hInfluence * 0.1;
    return Math.max(0, Math.min(1, t));
  }

  function moistureAt(x, y) {
    // 3 lớp hướng khác nhau để tránh vệt
    const m1 = dfbm2(x, y, rSeed + 101, 0.004, 4, 2.0, 0.55, 0.5, 0.009, 28);
    const m2 = dfbm2(x, y, rSeed + 202, 0.004, 4, 2.0, 0.55, -0.7, 0.008, 25);
    const m3 = dfbm2(x, y, rSeed + 303, 0.004, 4, 2.0, 0.55, 1.1, 0.01, 22);
    let mo = (m1 + m2 + m3) / 3;

    // Hiệu ứng chắn gió: giảm ẩm phía sau dãy núi
    const ridge = fbm2(x * 0.0012, y * 0.0012, rSeed + 404, 3, 2.0, 0.5);
    const shadow = 1 - ridge * 1.2;
    mo = mo * 0.8 + shadow * 0.2;

    return Math.max(0, Math.min(1, mo));
  }

  function biome(hNorm, landMask, mo, te){
    if(landMask < 0.4){
      const t = Math.max(0, Math.min(1, hNorm*3.5));
      if(t < 0.2) return C.oceanDeep;
      if(t < 0.5) return C.oceanMid;
      if(t < 0.8) return C.oceanShallow;
      return C.shelf;
    }
    if(landMask < 0.65){
      return mo > 0.6 ? C.mangrove : C.coast;
    }

    // núi, tuyết theo độ cao + nhiệt độ
    if(hNorm > 0.88) return te < 0.45 ? C.snow : C.alpine;
    if(hNorm > 0.78) return C.mountain;
    if(hNorm > 0.68) return C.highland;
    if(hNorm > 0.60) return C.hills;

    // vùng thấp theo ẩm + nhiệt
    if(te < 0.3) {
      if(mo < 0.25) return C.desert;
      if(mo < 0.4) return C.semiDesert;
      return C.steppe;
    }
    if(mo < 0.2) return C.desert;
    if(mo < 0.35) return C.badlands;
    if(mo < 0.45) return C.savanna;
    if(mo < 0.55) return C.grassland;
    if(mo < 0.65) return C.shrubland;
    if(mo < 0.75) return C.plains;
    if(mo < 0.85) return C.forest;
    return te > 0.55 ? C.rainforest : C.swamp;
  }

  // Slow path: compute in browser only if no pre-colored RGBA was embedded
  if (!rgbaB64) (async () => {
    const { H, L } = await loadArrays();
    const CLS = new Uint16Array(N);
    const okLen = Math.min(N, H.length, L.length);
    if (okLen !== N) {
      console.warn('Dimension mismatch:', { expected: N, heightLen: H.length, landLen: L.length });
    }
    for(let y=0;y<height;y++){
      for(let x=0;x<width;x++){
        const idx = y*width + x;
        if (idx >= okLen) continue; // guard index overflow
        const hU8 = H[idx];
        const lU8 = L[idx];
        const h = hU8/255;
        const mo = moistureAt(x,y);
        const te = temperatureAt(x,y);
        const id = biomeId(h, lU8/255, mo, te);
        CLS[idx] = id;
        const col = (id>=0 && id<PALETTE.length && PALETTE[id]) ? PALETTE[id] : [80,150,60];
        const o = idx*4; dataArr[o]=col[0]; dataArr[o+1]=col[1]; dataArr[o+2]=col[2]; dataArr[o+3]=255;
      }
    }
    ctx.putImageData(img, 0, 0);

  // Region segmentation and borders (skip for huge canvases)
  if (N <= 3000000) {
    const lab = new Int32Array(N); for(let i=0;i<N;i++) lab[i] = -1;
    const maxArea = Math.max(15000, Math.floor(N*0.004));
    let nextId = 1;
    const stack = new Int32Array(Math.min(N, 65536)); // chunked stack buffer

    function flood(start){
      const base = CLS[start];
      let comp = [];
      let sp = 0; stack[sp++] = start; lab[start] = -2;
      while (sp>0){
        const idx = stack[--sp];
        comp.push(idx);
        const x = idx % width, y = (idx/width)|0;
        // neighbors
        const nbs = [idx-1, idx+1, idx-width, idx+width];
        if (x===0) nbs[0] = -1; if (x===width-1) nbs[1] = -1; if (y===0) nbs[2] = -1; if (y===height-1) nbs[3] = -1;
        for (let k=0;k<4;k++){
          const ni = nbs[k]; if (ni<0) continue;
          if (lab[ni]===-1 && CLS[ni]===base){ lab[ni] = -2; if (sp>=stack.length) { stack[0]=ni; sp=1; } else { stack[sp++]=ni; } }
        }
      }
      return comp;
    }

    function kmeansSplit(comp, k){
      if (k<=1) return [comp];
      const seeds = [];
      const step = Math.max(1, Math.floor(comp.length / k));
      for(let i=0;i<k;i++) seeds.push(comp[Math.min(comp.length-1, i*step + ((i*997)%step))]);
      let centers = seeds.map(si=>({x: si%width, y: (si/width)|0}));
      let assign = new Int16Array(comp.length);
      for(let iter=0;iter<3;iter++){
        // assign
        for(let i=0;i<comp.length;i++){
          const idx = comp[i]; const x = idx%width, y=(idx/width)|0;
          let best=0, bestd=1e15;
          for(let c=0;c<centers.length;c++){
            const dx=x-centers[c].x, dy=y-centers[c].y; const d=dx*dx+dy*dy;
            if (d<bestd){bestd=d; best=c;}
          }
          assign[i]=best;
        }
        // update
        const sx=new Array(centers.length).fill(0), sy=new Array(centers.length).fill(0), sc=new Array(centers.length).fill(0);
        for(let i=0;i<comp.length;i++){ const a=assign[i]; const idx=comp[i]; sx[a]+=idx%width; sy[a]+=(idx/width)|0; sc[a]++; }
        for(let c=0;c<centers.length;c++){ if(sc[c]>0){ centers[c].x = Math.round(sx[c]/sc[c]); centers[c].y = Math.round(sy[c]/sc[c]); } }
      }
      const parts = Array.from({length: centers.length}, ()=>[]);
      for(let i=0;i<comp.length;i++){ parts[assign[i]].push(comp[i]); }
      return parts;
    }

    for(let i=0;i<N;i++){
      if (lab[i]!==-1) continue;
      const comp = flood(i);
      const area = comp.length;
      if (area===0) continue;
      const k = Math.max(1, Math.ceil(area / maxArea));
      if (k===1){
        const id = nextId++;
        for(const p of comp) lab[p]=id;
      } else {
        const parts = kmeansSplit(comp, Math.min(k, 8));
        for(let c=0;c<parts.length;c++){
          const id = nextId++;
          for(const p of parts[c]) lab[p]=id;
        }
      }
    }

    // Draw region borders (white 1px lines)
    const drawWhite = (idx)=>{ const o=idx*4; dataArr[o]=255; dataArr[o+1]=255; dataArr[o+2]=255; };
    for(let y=0;y<height;y++){
      for(let x=0;x<width;x++){
        const idx=y*width+x; const id=lab[idx];
        if (x+1<width && lab[idx+1]!==id) { drawWhite(idx); }
        if (y+1<height && lab[idx+width]!==id) { drawWhite(idx); }
      }
    }
  }
  // === Overlay Region / Group / Location ===
  function circle(x, y, r, stroke, fill, sw=1){
    ctx.save();
    if(fill){ ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill(); }
    if(stroke){ ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.stroke(); }
    ctx.restore();
  }
  // scale world -> canvas coordinates
  function sx(x){ return Math.round((x - wx.min) * scaleX); }
  function sy(y){ return Math.round((y - wy.min) * scaleY); }

  for(const continent of world.continents ?? []){
    for(const region of continent.regions ?? []){
      circle(sx(region.center.x), sy(region.center.y), Math.max(1, region.radius * avgScale), "rgba(255,255,255,0.35)", "rgba(255,255,255,0.06)", Math.max(1, 1*avgScale));
      for(const g of region.locationGroups ?? []){
        circle(sx(g.center.x), sy(g.center.y), Math.max(1, g.radius * avgScale), "rgba(255,255,0,0.45)", "rgba(255,255,0,0.07)", Math.max(1, 0.5*avgScale));
        for(const loc of g.locations ?? []){
          circle(sx(loc.coord.x), sy(loc.coord.y), Math.max(1, 2*avgScale), "#fff", "#000", Math.max(0.5, 0.5*avgScale));
        }
      }
    }
  }
  })();
</script>
</body></html>`;
}
