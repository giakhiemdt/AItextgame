// modules/worldgen/config/worldgen.config.ts

// Cấu hình high-level cho world map (tọa độ, noise) dùng chung giữa generator và renderer
export const WorldGenConfig = {
  coordinateRange: {
    // Đồng bộ 1:1 với dữ liệu địa hình (WIDTH x HEIGHT)
    x: { min: 0, max: 10000 },
    y: { min: 0, max: 6000 },
  },
  // Noise nền địa hình (elevation)
  noise: {
    frequency: 0.004,
    octaves: 4,
    lacunarity: 2.0,
    gain: 0.5,
  },
  // Noise độ ẩm để phân biome
  moistureNoise: {
    frequency: 0.004,
    octaves: 3,
    lacunarity: 2.0,
    gain: 0.55,
  },
  // Tham số mặt nạ lục địa, đồng bộ với renderer canvas
  continentNoise: {
    frequency: 0.0012,
    octaves: 5,
    lacunarity: 2.0,
    gain: 0.5,
    threshold: 0.46,
    coastWidth: 0.03,
    radialBias: 0.35,
    warpFrequency: 0.006,
    warpStrength: 60,
  },
};

export type CoordRange = typeof WorldGenConfig.coordinateRange;
