// modules/worldgen/types/world.ts

export interface World {
    seed: number;
    continents: Continent[];
  }
  
  export interface Continent {
    id: string;
    name: string;
    regions: Region[];
  }
  
export interface Region {
    id: string;
    name: string;
    biome: Biome;
    center: { x: number; y: number };
    radius: number;
    locationGroups: LocationGroup[];
  }
  
  export interface LocationGroup {
    id: string;
    name: string;
    terrain: TerrainType;
    center: { x: number; y: number };
    radius: number;
    locations: Location[];
  }
  
  export interface Location {
    id: string;
    name: string;
    coord: { x: number; y: number };
  }
  
  export type Biome =
    | "ocean" | "coast"
    | "beach"
    | "plains" | "grassland" | "savanna" | "steppe"
    | "forest" | "rainforest" | "swamp"
    | "desert" | "badlands"
    | "hills" | "highland"
    | "mountain" | "snow" | "tundra";
  
  export type TerrainType = "urban" | "wild" | "ruins" | "cave";
  
