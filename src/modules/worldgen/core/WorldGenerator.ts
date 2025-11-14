// modules/worldgen/core/WorldGenerator.ts
// Giữ file này làm facade mỏng để không phá vỡ import cũ,
// trỏ sang generator địa hình đã tách nhỏ trong generators/terrain.
export { generateTerrain as generate } from "../generators/terrain";
