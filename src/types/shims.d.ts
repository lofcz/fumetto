declare module "skeleton-tracing-js" {
  export interface SkeletonTraceResult {
    polylines: Array<Array<[number, number]>>;
    rects: Array<[number, number, number, number]>;
  }
  const TraceSkeleton: {
    fromBoolArray(arr: Uint8Array | number[], w: number, h: number, opts?: { maxIter?: number; chunkSize?: number }): SkeletonTraceResult;
    fromImageData(imageData: ImageData, opts?: { maxIter?: number; chunkSize?: number }): SkeletonTraceResult;
  };
  export default TraceSkeleton;
}

declare module "simplify-js" {
  export interface SimplifyPoint {
    x: number;
    y: number;
  }
  export default function simplify<T extends SimplifyPoint>(
    points: T[],
    tolerance?: number,
    highestQuality?: boolean,
  ): T[];
}

declare module "fit-curve" {
  export type Vec2 = [number, number];
  export type CubicCurve = [Vec2, Vec2, Vec2, Vec2];
  export default function fitCurve(points: Vec2[], maxError: number): CubicCurve[];
}

declare module "polygon-offset" {
  export default class Offset {
    data(points: number[][] | number[][][]): this;
    arcSegments(count: number): this;
    margin(distance: number): number[][];
    padding(distance: number): number[][];
    offset(distance: number): number[][];
  }
}

declare module "*.scss" {
  const classes: Record<string, string>;
  export default classes;
}

declare module "*.css" {
  const classes: Record<string, string>;
  export default classes;
}
