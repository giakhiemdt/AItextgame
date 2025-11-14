// modules/worldgen/core/worldgen.ts
import { World, Continent, Region, LocationGroup, Location, Biome, TerrainType } from "../types/world";
import { TerrainData } from "../types/terrain";
import { randomInt, randomPick, randomId } from "../utils/random";
import { WorldGenConfig } from "../config/worldgen.config";

const BIOMES: Biome[] = [
  "ocean", "coast", "beach",
  "plains", "grassland", "savanna", "steppe",
  "forest", "rainforest", "swamp",
  "desert", "badlands",
  "hills", "highland",
  "mountain", "snow", "tundra",
];

const GROUP_TERRAINS: TerrainType[] = ["urban", "wild", "ruins", "cave"];

function randInRange(min: number, max: number) {
  return min + Math.random() * (max - min);
}

function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

// Lấy ngẫu nhiên toạ độ bên trong khoảng cấu hình
function randomCoord() {
  const rx = WorldGenConfig.coordinateRange.x;
  const ry = WorldGenConfig.coordinateRange.y;
  return { x: randInRange(rx.min, rx.max), y: randInRange(ry.min, ry.max) };
}

// Lấy điểm gần tâm vùng với độ lệch nhỏ (để các group/loc bám quanh region)
function jitterAround(cx: number, cy: number, radius: number) {
  const angle = Math.random() * Math.PI * 2;
  const r = Math.random() * radius;
  return { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
}

export function generator(seed: number, terrain?: TerrainData): World {
  // Ghi seed vào world, chưa áp dụng PRNG có seed để giữ đơn giản
  const world: World = {
    seed,
    continents: [],
  };

  const isLand = (x: number, y: number) => {
    if (!terrain) return true; // fallback nếu chưa có terrain
    const xi = Math.round(x), yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= terrain.width || yi >= terrain.height) return false;
    return terrain.land[yi * terrain.width + xi] === 255;
  };

  // kiểm tra một vòng tròn nằm phần lớn trên đất liền (8 tia kiểm tra)
  function circleMostlyOnLand(cx: number, cy: number, r: number) {
    if (!terrain) return true;
    const checks = 12;
    let ok = 0;
    for (let i = 0; i < checks; i++) {
      const a = (i / checks) * Math.PI * 2;
      const tx = Math.round(cx + Math.cos(a) * r * 0.7);
      const ty = Math.round(cy + Math.sin(a) * r * 0.7);
      if (isLand(tx, ty)) ok++;
    }
    // yêu cầu >= 10/12 điểm là đất
    return ok >= 10;
  }

  const numContinents = randomInt(1, 2);
  for (let i = 0; i < numContinents; i++) {
    const contId = randomId("cont");
    const continent: Continent = {
      id: contId,
      name: `Continent ${i + 1}`,
      regions: [],
    };

    const numRegions = randomInt(3, 6);
    for (let r = 0; r < numRegions; r++) {
      const regId = randomId("reg");
      // chọn tâm vùng trên đất
      let center = randomCoord();
      let tries = 0;
      while (!isLand(center.x, center.y) && tries++ < 5000) center = randomCoord();
      const radius = randInRange(80, 220);
      const region: Region = {
        id: regId,
        name: `Region ${r + 1}`,
        biome: randomPick(BIOMES),
        center: { x: Math.round(center.x), y: Math.round(center.y) },
        radius: Math.round(radius),
        locationGroups: [],
      };

      const numGroups = randomInt(2, 4);
      for (let g = 0; g < numGroups; g++) {
        const grpId = randomId("grp");
        // đặt group không chồng lấp
        let gcenter = jitterAround(region.center.x, region.center.y, region.radius * 0.65);
        let gradius = clamp(region.radius * randInRange(0.25, 0.45), 24, region.radius - 16);
        let triesG = 0;
        const noOverlap = (cx: number, cy: number, rNew: number) =>
          region.locationGroups.every((e) => {
            const dx = cx - e.center.x, dy = cy - e.center.y;
            const dist = Math.hypot(dx, dy);
            return dist >= (rNew + e.radius + 8); // 8px đệm
          });
        while (
          triesG++ < 200 && (
            !isLand(gcenter.x, gcenter.y) ||
            !circleMostlyOnLand(gcenter.x, gcenter.y, gradius) ||
            Math.hypot(gcenter.x - region.center.x, gcenter.y - region.center.y) > region.radius - gradius - 6 ||
            !noOverlap(gcenter.x, gcenter.y, gradius)
          )
        ) {
          gcenter = jitterAround(region.center.x, region.center.y, region.radius * 0.7);
          gradius = clamp(region.radius * randInRange(0.22, 0.45), 20, region.radius - 12);
        }
        const group: LocationGroup = {
          id: grpId,
          name: `Group ${g + 1}`,
          terrain: randomPick(GROUP_TERRAINS),
          center: { x: Math.round(gcenter.x), y: Math.round(gcenter.y) },
          radius: Math.round(gradius),
          locations: [],
        };

        const numLocations = randomInt(6, 14);
        for (let k = 0; k < numLocations; k++) {
          const locId = randomId("loc");
          // đặt điểm trong group, đảm bảo không trùng quá gần và nằm trên đất
          let lpt = jitterAround(group.center.x, group.center.y, group.radius * 0.85);
          let triesL = 0;
          const minDist = 4;
          while (
            triesL++ < 500 && (
              !isLand(lpt.x, lpt.y) ||
              Math.hypot(lpt.x - group.center.x, lpt.y - group.center.y) > group.radius - 2 ||
              group.locations.some((p) => Math.hypot(p.coord.x - lpt.x, p.coord.y - lpt.y) < minDist)
            )
          ) {
            lpt = jitterAround(group.center.x, group.center.y, group.radius * 0.9);
          }
          const loc: Location = {
            id: locId,
            name: `L${k + 1}`,
            coord: { x: Math.round(lpt.x), y: Math.round(lpt.y) },
          };
          group.locations.push(loc);
        }

        region.locationGroups.push(group);
      }

      continent.regions.push(region);
    }

    world.continents.push(continent);
  }

  return world;
}
