// modules/worldgen/types/terrain.ts

export interface TerrainData {
  width: number;
  height: number;
  // Optional, for future use
  heightMap?: Uint8Array;
  land: Uint8Array;
}
