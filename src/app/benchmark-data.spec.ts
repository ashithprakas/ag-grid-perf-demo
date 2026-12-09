import { describe, expect, it } from 'vitest';
import {
  CATEGORIES,
  applyRandomDelta,
  computeMedian,
  computeP95,
  computeSpeedup,
  generateSkuBatch,
  generateSkuDatasetChunked,
  mulberry32,
} from './benchmark-data';

describe('benchmark-data', () => {
  it('generates 50,000 deterministic rows with unique SKUs and valid fields', () => {
    const rows = generateSkuBatch(0, 50_000);
    expect(rows).toHaveLength(50_000);

    const skus = new Set<string>();
    for (const r of rows) {
      skus.add(r.sku);
      expect(CATEGORIES).toContain(r.category);
      expect(r.price).toBeGreaterThanOrEqual(12);
      expect(r.stock).toBeGreaterThanOrEqual(0);
      expect(['Low', 'Watch', 'Critical']).toContain(r.reorderRisk);
    }
    expect(skus.size).toBe(50_000);
    expect(rows[0].sku).toBe('SKU-000001');
    expect(rows[49_999].sku).toBe('SKU-050000');
  });

  it('generates dataset in chunks and preserves order and total row count', async () => {
    let yields = 0;
    const progressCalls: number[] = [];
    const rows = await generateSkuDatasetChunked(
      5_500,
      async () => {
        yields += 1;
      },
      (loaded) => progressCalls.push(loaded),
      0, // force a yield between every 2,000-row batch
    );

    expect(rows).toHaveLength(5_500);
    expect(rows[0].sku).toBe('SKU-000001');
    expect(rows[5_499].sku).toBe('SKU-005500');
    expect(yields).toBe(2);
    expect(progressCalls.at(-1)).toBe(5_500);
  });

  it('applies exact delta count without mutating original row array', () => {
    const initial = generateSkuBatch(0, 1_000);
    const rng = mulberry32(42);
    const { updatedRows, nextRows } = applyRandomDelta(initial, 250, rng, '15:01:02.123');

    expect(updatedRows).toHaveLength(250);
    expect(nextRows).toHaveLength(1_000);
    expect(nextRows).not.toBe(initial);

    const updatedIds = new Set(updatedRows.map((r) => r.sku));
    expect(updatedIds.size).toBe(250);
    for (const u of updatedRows) {
      expect(u.updatedAt).toBe('15:01:02.123');
      expect(u.price).toBeGreaterThanOrEqual(4);
      expect(u.stock).toBeGreaterThanOrEqual(0);
    }
  });

  it('computes median, p95, and speedup metrics accurately including edge cases', () => {
    expect(computeMedian([])).toBe(0);
    expect(computeP95([])).toBe(0);
    expect(computeMedian([12])).toBe(12);
    expect(computeMedian([10, 40, 20, 30])).toBe(25);
    expect(computeP95([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])).toBe(100);

    const cmp = computeSpeedup(
      { samples: [42, 48], medianMs: 45, p95Ms: 48, avgFps: 24 },
      { samples: [4, 5], medianMs: 4.5, p95Ms: 5, avgFps: 60 },
    );
    expect(cmp.speedupPct).toBe(90);
    expect(cmp.speedupFactor).toBe(10);

    const subMsCmp = computeSpeedup(
      { samples: [30], medianMs: 30, p95Ms: 30, avgFps: 20 },
      { samples: [0], medianMs: 0, p95Ms: 0.1, avgFps: 60 },
    );
    expect(subMsCmp.speedupPct).toBeGreaterThan(99);
    expect(subMsCmp.speedupFactor).toBeGreaterThan(1);
  });
});
