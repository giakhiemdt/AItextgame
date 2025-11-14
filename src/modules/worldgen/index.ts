// modules/worldgen/index.ts
import { generator } from "./core/worldgen";
import type { TerrainData } from "./types/terrain";

export class WorldGenerator {
  private seed: number;

  constructor(seed: number) {
    this.seed = seed;
  }

  generateFullWorld(terrain?: TerrainData) {
    return generator(this.seed, terrain);
  }
}
