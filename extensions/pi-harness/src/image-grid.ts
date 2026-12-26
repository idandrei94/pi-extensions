/**
 * DeepSeek V4.1 image token grid rules, ported from deepseek-harness
 * packages/llm/llm-deepseek/src/image-tokens.ts.
 *
 * Defaults: 14px patch, 3:1 per-axis downsample, 1024-token cap per image,
 * 544x544 pixel floor. The values can be overridden through harness config.
 */

export const PATCH_SIZE = 14;
export const DOWNSAMPLE_RATIO = 3;
export const CELL_SIZE = PATCH_SIZE * DOWNSAMPLE_RATIO;
export const MAX_IMAGE_TOKENS = 1024;
export const MIN_PIXELS = 544 * 544;

export interface GridOptions {
  patchSize?: number;
  downsample?: number;
  maxTokens?: number;
  minPixels?: number;
}

interface ResolvedGridOptions {
  patchSize: number;
  downsample: number;
  cellSize: number;
  maxTokens: number;
  minPixels: number;
}

function resolveOptions(options: GridOptions = {}): ResolvedGridOptions {
  const patchSize = Math.max(1, Math.floor(options.patchSize ?? PATCH_SIZE));
  const downsample = Math.max(1, Math.floor(options.downsample ?? DOWNSAMPLE_RATIO));
  return {
    patchSize,
    downsample,
    cellSize: patchSize * downsample,
    maxTokens: Math.max(1, Math.floor(options.maxTokens ?? MAX_IMAGE_TOKENS)),
    minPixels: Math.max(1, Math.floor(options.minPixels ?? MIN_PIXELS)),
  };
}

export interface DeepSeekDimensions {
  width: number;
  height: number;
  tokens: number;
  resized: boolean;
}

const intDiv = (value: number, divisor: number): number => Math.floor(value / divisor);
const ceilDiv = (value: number, divisor: number): number => Math.floor((value + divisor - 1) / divisor);

export function gridTokens(gridHeight: number, gridWidth: number): number {
  return gridHeight * (gridWidth + 1) + 2;
}

export function gridCells(paddedLength: number, options: GridOptions = {}): number {
  const { patchSize, downsample } = resolveOptions(options);
  return ceilDiv(intDiv(paddedLength, patchSize), downsample);
}

export function paddedDimension(value: number, options: GridOptions = {}): number {
  const { patchSize } = resolveOptions(options);
  return ceilDiv(value, patchSize) * patchSize;
}

export function imageGridTokens(width: number, height: number, options: GridOptions = {}): number {
  return gridTokens(
    gridCells(paddedDimension(height, options), options),
    gridCells(paddedDimension(width, options), options),
  );
}

interface GridResize {
  gridHeight: number;
  gridWidth: number;
  bestHeight: number;
  bestWidth: number;
  numTokens: number;
}

function solveResizeRatio(height: number, width: number, budget: number, opts: ResolvedGridOptions): GridResize {
  const aspect = height / width;
  const idealGridWidth = Math.sqrt((budget - 2) / aspect + 0.25) - 0.5;
  const idealGridHeight = idealGridWidth * aspect;
  let bestHeight: number;
  let bestWidth: number;
  if (idealGridWidth < 1) {
    const solvedGridWidth = 1;
    const solvedGridHeight = intDiv(budget - 2, solvedGridWidth + 1);
    bestWidth = solvedGridWidth * opts.cellSize;
    bestHeight = solvedGridHeight * opts.cellSize;
  } else if (idealGridHeight < 1) {
    const solvedGridHeight = 1;
    const solvedGridWidth = intDiv(budget - 2, solvedGridHeight) - 1;
    bestWidth = solvedGridWidth * opts.cellSize;
    bestHeight = solvedGridHeight * opts.cellSize;
  } else {
    const solvedGridWidth = Math.trunc(idealGridWidth);
    const solvedGridHeight = Math.trunc(idealGridHeight);
    const scale = Math.min((solvedGridWidth * opts.cellSize) / width, (solvedGridHeight * opts.cellSize) / height);
    bestWidth = Math.trunc((width * scale) / opts.patchSize) * opts.patchSize;
    bestHeight = Math.trunc((height * scale) / opts.patchSize) * opts.patchSize;
  }
  const gridHeight = gridCells(bestHeight, opts);
  const gridWidth = gridCells(bestWidth, opts);
  return { gridHeight, gridWidth, bestHeight, bestWidth, numTokens: gridTokens(gridHeight, gridWidth) };
}

function safeResize(
  height: number,
  width: number,
  paddedHeight: number,
  paddedWidth: number,
  opts: ResolvedGridOptions,
): GridResize {
  const gridHeight = gridCells(paddedHeight, opts);
  const gridWidth = gridCells(paddedWidth, opts);
  const direct: GridResize = {
    gridHeight,
    gridWidth,
    bestHeight: paddedHeight,
    bestWidth: paddedWidth,
    numTokens: gridTokens(gridHeight, gridWidth),
  };
  if (direct.numTokens <= opts.maxTokens) return direct;
  const solved = solveResizeRatio(height, width, opts.maxTokens, opts);
  if (solved.numTokens > opts.maxTokens) {
    throw new Error(`deepseek image tokens: no grid fits the token budget for ${width}x${height}`);
  }
  return solved;
}

function applyMinPixels(width: number, height: number, minPixels: number): { width: number; height: number } {
  const pixels = width * height;
  if (pixels > 0 && pixels < minPixels) {
    const scale = Math.sqrt(minPixels / pixels);
    return { width: Math.trunc(width * scale), height: Math.trunc(height * scale) };
  }
  return { width, height };
}

function resizeOnce(width: number, height: number, opts: ResolvedGridOptions): GridResize {
  const floored = applyMinPixels(width, height, opts.minPixels);
  const scaledWidth = floored.width;
  const scaledHeight = floored.height;
  const paddedWidth = paddedDimension(scaledWidth, opts);
  const paddedHeight = paddedDimension(scaledHeight, opts);
  return safeResize(scaledHeight, scaledWidth, paddedHeight, paddedWidth, opts);
}

function sameResize(a: GridResize, b: GridResize): boolean {
  return (
    a.gridHeight === b.gridHeight &&
    a.gridWidth === b.gridWidth &&
    a.bestHeight === b.bestHeight &&
    a.bestWidth === b.bestWidth &&
    a.numTokens === b.numTokens
  );
}

/**
 * Dimensions to send so the provider keeps the whole image: source dimensions
 * when the padded grid fits the token cap, otherwise the source aspect ratio at
 * the solved grid's long edge. Small images are never enlarged.
 */
export function deepSeekRequestImageDimensions(
  width: number,
  height: number,
  options: GridOptions = {},
): DeepSeekDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error(`Invalid image dimensions: ${width}x${height}`);
  }
  const opts = resolveOptions(options);
  // Corrupt or zero-sized images are clamped to 1px so preprocessing never throws.
  const sourceWidth = Math.max(1, Math.round(width));
  const sourceHeight = Math.max(1, Math.round(height));
  const floored = applyMinPixels(sourceWidth, sourceHeight, opts.minPixels);
  const sourceTokens = imageGridTokens(floored.width, floored.height, opts);
  if (sourceTokens <= opts.maxTokens) {
    return { width: sourceWidth, height: sourceHeight, tokens: sourceTokens, resized: false };
  }
  const solved = solveResizeRatio(sourceHeight, sourceWidth, opts.maxTokens, opts);
  const longEdge = sourceWidth >= sourceHeight ? solved.bestWidth : solved.bestHeight;
  const scale = longEdge / Math.max(sourceWidth, sourceHeight);
  const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
  const targetHeight = Math.max(1, Math.round(sourceHeight * scale));
  return {
    width: targetWidth,
    height: targetHeight,
    tokens: imageGridTokens(targetWidth, targetHeight, opts),
    resized: true,
  };
}

/** Vision tokens DeepSeek charges for one request image of the given dimensions. */
export function deepSeekImageTokens(width: number, height: number, options: GridOptions = {}): number {
  const opts = resolveOptions(options);
  let result = resizeOnce(width, height, opts);
  for (let iteration = 1; iteration < 10; iteration += 1) {
    const next = resizeOnce(result.bestWidth, result.bestHeight, opts);
    if (sameResize(next, result)) return result.numTokens;
    result = next;
  }
  throw new Error(`deepseek image tokens: resize did not converge for ${width}x${height}`);
}
