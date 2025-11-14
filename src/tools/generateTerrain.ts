import { generate as generateTerrain } from "../modules/worldgen/core/WorldGenerator";

// Sinh dữ liệu địa hình (height/landmask) vào thư mục data
(async () => {
  await generateTerrain();
})();
