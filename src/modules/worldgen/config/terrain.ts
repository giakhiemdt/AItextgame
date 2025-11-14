// modules/worldgen/config/terrain.ts

// Kích thước bản đồ chiều pixel cho bộ sinh địa hình nhị phân
export const WIDTH = 10000;
export const HEIGHT = 6000;

// Số lục địa
export const MIN_CONTINENTS = 1;
export const MAX_CONTINENTS = 2;

// Noise cho hình lục địa (mask đất/biển)
export const CONTINENT = {
  frequency:   0.0012,
  octaves:     5,
  lacunarity:  2.0,
  gain:        0.5,
  threshold:   0.47,
  coastWidth:  0.04,
  radialBias:  0.32,
  warpFrequency: 0.006,
  warpStrength:  65
};

// Noise địa hình nội bộ trên đất liền (độ cao tương đối)
export const HEIGHT_NOISE = {
  frequency:  0.0035,
  octaves:    4,
  lacunarity: 2.0,
  gain:       0.5
};

// Ridged mountain chains (orientation + anisotropy)
export const RIDGE = {
  frequency: 0.0016,   // base frequency in px^-1 (lower = longer chains)
  octaves: 4,
  lacunarity: 2.0,
  gain: 0.5,
  angleRad: -0.75,     // ≈ -43° (NW→SE)
  alongScale: 0.7,     // scale along ridge direction (smaller → longer)
  acrossScale: 1.8,    // scale across ridge (bigger → tighter spacing)
  secondAngleDelta: 0.35, // add a second set of chains rotated by +~20°
  ridgePower: 1.15,       // sharpen ridges
  mixPrimary: 0.6,
  mixSecondary: 0.4,
  collisionBoost: 0.5     // boost where two chains intersect
};

export const SEED = "vig-world-001"; // đổi để ra thế giới mới

// Khoảng cách tối thiểu giữa tâm các lục địa (để không dính nhau)
export const MIN_CENTER_DIST = Math.min(WIDTH, HEIGHT) * 0.45;

// Global envelope: khống chế lục địa chỉ nằm ở giữa bản đồ ~1/4 diện tích
// Diện tích ellipse so với toàn map ≈ (π/4) * rx * ry. Để ≈ 0.25 → rx*ry ≈ 0.318.
// Chọn rx=ry≈0.56 (0.56*0.56≈0.314) gần với 1/4.
export const GLOBAL_MASK = {
  // ~1/3 diện tích: rx*ry ≈ 0.424 (vì π/4 ≈ 0.785)
  // Chọn 0.66 để bù cho ngưỡng/biến dạng → ~33% thực tế
  radiusX: 0.66, // tỉ lệ theo nửa chiều rộng
  radiusY: 0.66, // tỉ lệ theo nửa chiều cao
  softness: 0.08, // băng mờ mép, đảm bảo không chạm viền
  // Warp nhẹ để hình chung không còn elip đều
  warpFrequency: 0.0008,
  warpStrength: 220 // pixel
};

// Biến thiên độ rộng dải bờ (coast) theo noise tần số thấp
export const COAST_VARIATION = {
  frequency: 0.0012,
  amount: 0.6, // 0..1: biên độ biến thiên; 0.6 → 70%..130% coastWidth
};

// Tham số sinh đảo nhỏ/quần đảo ở ngoài đại dương
export const ISLANDS = {
  enabled: true,
  // Đảo lớn (~20x diện tích so với trước): giảm tần số mạnh
  frequency: 0.0011,
  octaves: 3,
  lacunarity: 2.0,
  gain: 0.5,
  // Ngưỡng thấp hơn để mở rộng khối đảo
  baseThreshold: 0.58,
  warpFrequency: 0.010,
  warpStrength: 36,       // px, tăng méo nhẹ
  // Tăng nhẹ số cụm đảo
  coverageFrequency: 0.0010,
  coverageThreshold: 0.78,
  edgeMargin: 0.03,       // cách viền tối thiểu (tỉ lệ cạnh ngắn)
  strength: 1.0
};

// Mountain peaks (seed count) configuration for interior elevation model
export const PEAKS = {
  oneContinent: 28,  // số đỉnh khi có 1 lục địa
  twoContinents: 38  // số đỉnh khi có 2 lục địa
};
