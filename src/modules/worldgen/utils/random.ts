// modules/worldgen/utils/random.ts

export const randomInt = (min: number, max: number) => {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  };
  
  export const randomPick = <T>(arr: T[]): T => {
    return arr[Math.floor(Math.random() * arr.length)];
  };
  
  export const randomId = (prefix: string) => {
    return prefix + "_" + Math.random().toString(36).substring(2, 10);
  };
  