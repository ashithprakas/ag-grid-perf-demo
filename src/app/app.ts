import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  signal,
  viewChild,
} from '@angular/core';
import {
  BenchmarkComparison,
  CATEGORIES,
  CategoryName,
  GridMode,
  ModeSnapshot,
  SkuRow,
  applyRandomDelta,
  computeMedian,
  computeP95,
  computeSpeedup,
  generateSkuDatasetChunked,
  mulberry32,
} from './benchmark-data';
import { PerfGrid } from './perf-grid';

type RowTarget = 10_000 | 25_000 | 50_000;
type StreamRate = 100 | 250 | 500;

async function yieldToMainThread(): Promise<void> {
  const win = window as Window & { scheduler?: { yield?: () => Promise<void> } };
  if (win.scheduler && typeof win.scheduler.yield === 'function') {
    await win.scheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

@Component({
  selector: 'app-root',
  imports: [PerfGrid],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit, OnDestroy {
  private readonly grid = viewChild(PerfGrid);

  protected readonly categories = CATEGORIES;
  protected readonly mode = signal<GridMode>('after');
  protected readonly rowTarget = signal<RowTarget>(50_000);
  protected readonly streamRate = signal<StreamRate>(250);
  protected readonly loadingProgress = signal<{ loaded: number; total: number } | null>({
    loaded: 0,
    total: 50_000,
  });

  protected readonly initialRows = signal<SkuRow[]>([]);
  protected readonly quickFilter = signal('');
  protected readonly activeCategory = signal<CategoryName | 'All'>('All');

  protected readonly manualPaused = signal(false);
  protected readonly offscreenPaused = signal(false);
  protected readonly tabHidden = signal(false);
  protected readonly streamActive = computed(
    () => !this.manualPaused() && !this.offscreenPaused() && !this.tabHidden() && !this.loadingProgress(),
  );

  // Live telemetry signals
  protected readonly fps = signal(60);
  protected readonly lastUpdateMs = signal(0);
  protected readonly samples = signal<number[]>([]);
  protected readonly p95Ms = computed(() => computeP95(this.samples()));
  protected readonly medianMs = computed(() => computeMedian(this.samples()));
  protected readonly longTasksCount = signal<number | null>(0);
  protected readonly totalTicks = signal(0);

  // Captured snapshots per mode + A/B benchmark runner state
  protected readonly beforeSnapshot = signal<ModeSnapshot | null>(null);
  protected readonly afterSnapshot = signal<ModeSnapshot | null>(null);
  protected readonly benchmarkPhase = signal<'idle' | 'running-before' | 'running-after'>('idle');

  protected readonly comparison = computed<BenchmarkComparison | null>(() => {
    const before = this.beforeSnapshot();
    const after = this.afterSnapshot();
    if (!before || !after) return null;
    return computeSpeedup(before, after);
  });

  // Theme toggle (following dark-mode-toggle guidance: store only explicit override)
  protected readonly storedScheme = signal<'light' | 'dark' | null>(this.readStoredScheme());
  protected readonly osDark = signal(
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  protected readonly resolvedScheme = computed<'light' | 'dark'>(
    () => this.storedScheme() ?? (this.osDark() ? 'dark' : 'light'),
  );

  private workingRows: SkuRow[] = [];
  private rng = mulberry32(90210);
  private streamTimer?: number;
  private rafId?: number;
  private fpsSamples: number[] = [];
  private frameCounter = 0;
  private fpsWindowStart = 0;
  private longTaskObserver?: PerformanceObserver;
  private benchmarkTimer?: number;
  private searchTimer?: number;
  private datasetGenerationId = 0;
  private mediaQuery?: MediaQueryList;

  private readonly onStorage = (e: StorageEvent) => {
    if (e.key === 'color-scheme') {
      this.storedScheme.set(this.readStoredScheme());
      this.applyMetaScheme(this.storedScheme() ?? 'light dark');
    }
  };

  private readonly onVisibility = () => {
    this.tabHidden.set(document.hidden);
  };

  private readonly onMediaChange = (e: MediaQueryListEvent) => {
    this.osDark.set(e.matches);
  };

  ngOnInit(): void {
    window.addEventListener('storage', this.onStorage);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    this.mediaQuery.addEventListener('change', this.onMediaChange);

    this.startFpsMeter();
    this.startLongTaskObserver();
    void this.loadDataset(this.rowTarget());
  }

  ngOnDestroy(): void {
    window.removeEventListener('storage', this.onStorage);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.mediaQuery?.removeEventListener('change', this.onMediaChange);
    if (this.streamTimer) clearInterval(this.streamTimer);
    if (this.benchmarkTimer) clearTimeout(this.benchmarkTimer);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.longTaskObserver?.disconnect();
  }

  protected toggleTheme(): void {
    const current = this.resolvedScheme();
    const target: 'light' | 'dark' = current === 'dark' ? 'light' : 'dark';
    const system: 'light' | 'dark' = this.osDark() ? 'dark' : 'light';

    if (target !== system) {
      try {
        localStorage.setItem('color-scheme', target);
      } catch {
        // Ignore storage write errors when site storage is blocked
      }
      this.storedScheme.set(target);
      this.applyMetaScheme(target);
    } else {
      try {
        localStorage.removeItem('color-scheme');
      } catch {
        // Ignore storage write errors
      }
      this.storedScheme.set(null);
      this.applyMetaScheme('light dark');
    }
  }

  protected setMode(nextMode: GridMode): void {
    if (nextMode === this.mode()) return;
    this.snapshotCurrentMode();
    this.resetModeTelemetry();
    this.mode.set(nextMode);
  }

  protected async onRowTargetChange(event: Event): Promise<void> {
    const val = Number((event.target as HTMLSelectElement).value);
    const target: RowTarget = val === 10_000 ? 10_000 : val === 25_000 ? 25_000 : 50_000;
    await this.setRowTarget(target);
  }

  protected onStreamRateChange(event: Event): void {
    const val = Number((event.target as HTMLSelectElement).value);
    const rate: StreamRate = val === 100 ? 100 : val === 500 ? 500 : 250;
    this.setStreamRate(rate);
  }

  protected async setRowTarget(target: RowTarget): Promise<void> {
    if (target === this.rowTarget()) return;
    this.rowTarget.set(target);
    this.beforeSnapshot.set(null);
    this.afterSnapshot.set(null);
    await this.loadDataset(target);
  }

  protected setStreamRate(rate: StreamRate): void {
    this.streamRate.set(rate);
  }

  protected togglePause(): void {
    this.manualPaused.update((p) => !p);
  }

  protected burstUpdates(): void {
    if (this.workingRows.length === 0) return;
    const { updatedRows, nextRows } = applyRandomDelta(this.workingRows, 1_000, this.rng);
    this.workingRows = nextRows;
    this.grid()?.applyTick(updatedRows, nextRows);
  }

  protected runAbBenchmark(): void {
    if (this.benchmarkPhase() !== 'idle' || this.workingRows.length === 0) return;
    this.manualPaused.set(false);
    this.beforeSnapshot.set(null);
    this.afterSnapshot.set(null);
    this.resetModeTelemetry();
    this.mode.set('before');
    this.benchmarkPhase.set('running-before');

    this.benchmarkTimer = window.setTimeout(() => {
      this.snapshotCurrentMode();
      this.resetModeTelemetry();
      this.mode.set('after');
      this.benchmarkPhase.set('running-after');

      this.benchmarkTimer = window.setTimeout(() => {
        this.snapshotCurrentMode();
        this.benchmarkPhase.set('idle');
      }, 2_600);
    }, 2_600);
  }

  protected onUpdateMeasured(ms: number): void {
    this.lastUpdateMs.set(ms);
    this.totalTicks.update((t) => t + 1);
    this.samples.update((prev) => {
      const next = prev.length >= 40 ? prev.slice(1) : prev.slice();
      next.push(ms);
      return next;
    });
    this.snapshotCurrentMode();
  }

  protected onOffscreenChange(skipped: boolean): void {
    this.offscreenPaused.set(skipped);
  }

  protected exportCsv(): void {
    this.grid()?.exportCsv();
  }

  protected onSearchInput(event: Event): void {
    const val = (event.target as HTMLInputElement).value;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = window.setTimeout(() => {
      this.quickFilter.set(val);
    }, 120);
  }

  protected setCategory(cat: CategoryName | 'All'): void {
    this.activeCategory.set(cat);
  }

  private async loadDataset(total: RowTarget): Promise<void> {
    const genId = ++this.datasetGenerationId;
    if (this.streamTimer) {
      clearInterval(this.streamTimer);
      this.streamTimer = undefined;
    }

    this.loadingProgress.set({ loaded: 0, total });
    const rows = await generateSkuDatasetChunked(
      total,
      yieldToMainThread,
      (loaded, totalCount) => {
        if (genId === this.datasetGenerationId) {
          this.loadingProgress.set({ loaded, total: totalCount });
        }
      },
      50,
    );

    if (genId !== this.datasetGenerationId) return;
    this.workingRows = rows;
    this.initialRows.set(rows);
    this.loadingProgress.set(null);
    this.resetModeTelemetry();
    this.startStreamLoop();
  }

  private startStreamLoop(): void {
    if (this.streamTimer) clearInterval(this.streamTimer);
    this.streamTimer = window.setInterval(() => {
      if (!this.streamActive() || this.workingRows.length === 0) return;
      const { updatedRows, nextRows } = applyRandomDelta(
        this.workingRows,
        this.streamRate(),
        this.rng,
      );
      this.workingRows = nextRows;
      this.grid()?.applyTick(updatedRows, nextRows);
    }, 250);
  }

  private snapshotCurrentMode(): void {
    const list = this.samples();
    if (list.length === 0) return;
    const avgFps =
      this.fpsSamples.length > 0
        ? Math.round(this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length)
        : this.fps();

    const snap: ModeSnapshot = {
      samples: list,
      medianMs: computeMedian(list),
      p95Ms: computeP95(list),
      avgFps,
    };

    if (this.mode() === 'before') {
      this.beforeSnapshot.set(snap);
    } else {
      this.afterSnapshot.set(snap);
    }
  }

  private resetModeTelemetry(): void {
    this.samples.set([]);
    this.fpsSamples = [];
    this.lastUpdateMs.set(0);
    if (this.longTasksCount() !== null) {
      this.longTasksCount.set(0);
    }
  }

  private startFpsMeter(): void {
    this.fpsWindowStart = performance.now();
    const tick = (now: number) => {
      this.frameCounter += 1;
      const elapsed = now - this.fpsWindowStart;
      if (elapsed >= 500) {
        const currentFps = Math.min(120, Math.round((this.frameCounter * 1000) / elapsed));
        this.fps.set(currentFps);
        if (this.streamActive()) {
          this.fpsSamples.push(currentFps);
          if (this.fpsSamples.length > 20) this.fpsSamples.shift();
        }
        this.frameCounter = 0;
        this.fpsWindowStart = now;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private startLongTaskObserver(): void {
    if (
      typeof PerformanceObserver === 'undefined' ||
      !PerformanceObserver.supportedEntryTypes?.includes('longtask')
    ) {
      this.longTasksCount.set(null);
      return;
    }
    this.longTaskObserver = new PerformanceObserver((list) => {
      const count = list.getEntries().length;
      this.longTasksCount.update((prev) => (prev ?? 0) + count);
    });
    try {
      this.longTaskObserver.observe({ type: 'longtask', buffered: false });
    } catch {
      this.longTasksCount.set(null);
    }
  }

  private readStoredScheme(): 'light' | 'dark' | null {
    try {
      const v = localStorage.getItem('color-scheme');
      return v === 'light' || v === 'dark' ? v : null;
    } catch {
      return null;
    }
  }

  private applyMetaScheme(content: 'light dark' | 'light' | 'dark'): void {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) {
      meta.content = content;
    }
  }
}
