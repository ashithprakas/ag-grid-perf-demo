export const CATEGORIES = [
  'Apparel',
  'Electronics',
  'Home Goods',
  'Beauty',
  'Sports',
  'Pantry',
] as const;

export type CategoryName = (typeof CATEGORIES)[number];
export type ReorderRisk = 'Low' | 'Watch' | 'Critical';
export type GridMode = 'before' | 'after';

export interface SkuRow {
  sku: string;
  product: string;
  category: CategoryName;
  warehouse: string;
  price: number;
  deltaPct: number;
  stock: number;
  reorderRisk: ReorderRisk;
  velocityPerDay: number;
  marginPct: number;
  updatedAt: string;
}

export interface ModeSnapshot {
  samples: number[];
  medianMs: number;
  p95Ms: number;
  avgFps: number;
}

export interface BenchmarkComparison {
  beforeMedianMs: number;
  afterMedianMs: number;
  beforeP95Ms: number;
  afterP95Ms: number;
  speedupPct: number;
  speedupFactor: number;
}

const WAREHOUSES = ['BLR-01', 'BOM-02', 'DEL-03', 'SIN-01', 'EWR-04', 'FRA-02'] as const;
const ADJECTIVES = [
  'Merino',
  'Compact',
  'Matte',
  'Thermal',
  'Modular',
  'Carbon',
  'Woven',
  'Insulated',
  'Ceramic',
  'Anodized',
] as const;
const NOUNS = [
  'Tracker',
  'Bottle',
  'Backpack',
  'Lamp',
  'Keyboard',
  'Kettle',
  'Jacket',
  'Serum',
  'Headset',
  'Organizer',
] as const;

/** Deterministic PRNG so datasets and benchmarks are reproducible across runs. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function classifyReorderRisk(stock: number, velocityPerDay: number): ReorderRisk {
  const daysLeft = velocityPerDay > 0 ? stock / velocityPerDay : 999;
  if (daysLeft < 5) return 'Critical';
  if (daysLeft < 14) return 'Watch';
  return 'Low';
}

export function formatTimeStamp(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function generateSkuBatch(startIndex: number, count: number, seedBase = 20261209): SkuRow[] {
  const rows: SkuRow[] = new Array(count);
  const rng = mulberry32(seedBase + startIndex);
  const initialTime = '15:00:00.000';

  for (let i = 0; i < count; i++) {
    const idx = startIndex + i;
    const category = CATEGORIES[idx % CATEGORIES.length];
    const warehouse = WAREHOUSES[(idx * 7 + Math.floor(rng() * 3)) % WAREHOUSES.length];
    const adj = ADJECTIVES[idx % ADJECTIVES.length];
    const noun = NOUNS[Math.floor(idx / ADJECTIVES.length) % NOUNS.length];

    const price = Number((12 + rng() * 238).toFixed(2));
    const deltaPct = Number(((rng() - 0.48) * 14).toFixed(2));
    const velocityPerDay = Number((1.5 + rng() * 32).toFixed(1));
    const stock = Math.floor(rng() * 650);
    const marginPct = Number((18 + rng() * 44).toFixed(1));

    rows[i] = {
      sku: `SKU-${String(idx + 1).padStart(6, '0')}`,
      product: `${adj} ${noun} #${(idx % 900) + 100}`,
      category,
      warehouse,
      price,
      deltaPct,
      stock,
      reorderRisk: classifyReorderRisk(stock, velocityPerDay),
      velocityPerDay,
      marginPct,
      updatedAt: initialTime,
    };
  }

  return rows;
}

/**
 * Generates up to 50k+ rows in time-budgeted chunks, yielding to the main thread
 * whenever a synchronous slice reaches budgetMs (default 50ms) to protect INP.
 */
export async function generateSkuDatasetChunked(
  totalRows: number,
  yieldFn: () => Promise<void>,
  onProgress?: (loaded: number, total: number) => void,
  budgetMs = 50,
): Promise<SkuRow[]> {
  if (totalRows <= 0) return [];

  const result: SkuRow[] = [];
  const chunkSize = 2000;
  let loaded = 0;
  let deadline = performance.now() + budgetMs;

  while (loaded < totalRows) {
    const batchCount = Math.min(chunkSize, totalRows - loaded);
    const batch = generateSkuBatch(loaded, batchCount);
    for (let i = 0; i < batch.length; i++) {
      result.push(batch[i]);
    }
    loaded += batchCount;
    onProgress?.(loaded, totalRows);

    if (loaded < totalRows && performance.now() >= deadline) {
      await yieldFn();
      deadline = performance.now() + budgetMs;
    }
  }

  return result;
}

/**
 * Produces an immutable next row array plus the subset of updated rows so both
 * legacy full-rebind and rescued async-transaction modes run against identical mutations.
 */
export function applyRandomDelta(
  rows: SkuRow[],
  count: number,
  rng: () => number,
  timestamp = formatTimeStamp(),
): { updatedRows: SkuRow[]; nextRows: SkuRow[] } {
  const total = rows.length;
  if (total === 0 || count <= 0) {
    return { updatedRows: [], nextRows: rows.slice() };
  }

  const targetCount = Math.min(count, total);
  const nextRows = rows.slice();
  const updatedRows: SkuRow[] = new Array(targetCount);
  const chosen = new Set<number>();

  while (chosen.size < targetCount) {
    chosen.add(Math.floor(rng() * total));
  }

  let outIdx = 0;
  for (const idx of chosen) {
    const prev = nextRows[idx];
    const pctStep = (rng() - 0.5) * 0.08;
    const nextPrice = Math.max(4, Number((prev.price * (1 + pctStep)).toFixed(2)));
    const nextDelta = Number((pctStep * 100).toFixed(2));
    const stockChange = Math.floor(rng() * 19) - 9;
    const nextStock = Math.max(0, prev.stock + stockChange);

    const updated: SkuRow = {
      ...prev,
      price: nextPrice,
      deltaPct: nextDelta,
      stock: nextStock,
      reorderRisk: classifyReorderRisk(nextStock, prev.velocityPerDay),
      updatedAt: timestamp,
    };

    nextRows[idx] = updated;
    updatedRows[outIdx++] = updated;
  }

  return { updatedRows, nextRows };
}

export function computeMedian(samples: number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Number(sorted[mid].toFixed(2));
  }
  return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
}

export function computeP95(samples: number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return Number(sorted[idx].toFixed(2));
}

export function computeSpeedup(before: ModeSnapshot, after: ModeSnapshot): BenchmarkComparison {
  const beforeMedianMs = before.medianMs;
  const afterMedianMs = after.medianMs;
  const beforeP95Ms = before.p95Ms;
  const afterP95Ms = after.p95Ms;

  if (beforeMedianMs <= 0) {
    return {
      beforeMedianMs,
      afterMedianMs,
      beforeP95Ms,
      afterP95Ms,
      speedupPct: 0,
      speedupFactor: 1,
    };
  }

  const safeAfter = Math.max(afterMedianMs, 0.05);
  const rawPct = ((beforeMedianMs - safeAfter) / beforeMedianMs) * 100;
  const speedupPct = Number(Math.max(-999, Math.min(99.9, rawPct)).toFixed(1));
  const speedupFactor = Number((beforeMedianMs / safeAfter).toFixed(1));

  return {
    beforeMedianMs,
    afterMedianMs,
    beforeP95Ms,
    afterP95Ms,
    speedupPct,
    speedupFactor,
  };
}
