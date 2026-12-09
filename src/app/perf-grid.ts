import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  input,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import {
  CellStyleModule,
  ClientSideRowModelApiModule,
  ClientSideRowModelModule,
  ColDef,
  CsvExportModule,
  ExternalFilterModule,
  GridApi,
  HighlightChangesModule,
  ModuleRegistry,
  NumberFilterModule,
  QuickFilterModule,
  RowApiModule,
  TextFilterModule,
  createGrid,
  themeQuartz,
} from 'ag-grid-community';
import { CategoryName, GridMode, SkuRow } from './benchmark-data';

ModuleRegistry.registerModules([
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  QuickFilterModule,
  TextFilterModule,
  NumberFilterModule,
  CellStyleModule,
  RowApiModule,
  CsvExportModule,
  HighlightChangesModule,
  ExternalFilterModule,
]);

const theme = themeQuartz.withParams({
  fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
  fontSize: 13,
  backgroundColor: 'var(--surface)',
  foregroundColor: 'var(--ink)',
  headerBackgroundColor: 'var(--surface-2)',
  headerTextColor: 'var(--ink-2)',
  headerFontWeight: 600,
  borderColor: 'var(--rule)',
  rowHoverColor: 'var(--hover)',
  accentColor: 'var(--accent)',
  wrapperBorder: false,
  wrapperBorderRadius: 0,
  spacing: 5,
});

function buildLegacyColumns(): ColDef<SkuRow>[] {
  return [
    {
      field: 'sku',
      headerName: 'SKU',
      width: 120,
      pinned: 'left',
      cellRenderer: (p: { value: string }) => {
        const wrap = document.createElement('span');
        wrap.className = 'legacy-cell';
        const code = document.createElement('code');
        code.textContent = p.value ?? '';
        wrap.appendChild(code);
        return wrap;
      },
    },
    {
      field: 'product',
      headerName: 'Product',
      minWidth: 190,
      flex: 1.4,
      cellRenderer: (p: { value: string; data?: SkuRow }) => {
        const box = document.createElement('div');
        box.className = 'legacy-stack';
        const title = document.createElement('strong');
        title.textContent = p.value ?? '';
        const sub = document.createElement('small');
        sub.textContent = `WH ${p.data?.warehouse ?? ''}`;
        box.append(title, sub);
        return box;
      },
    },
    {
      field: 'category',
      headerName: 'Category',
      width: 130,
      cellRenderer: (p: { value: string }) => {
        const badge = document.createElement('span');
        badge.className = 'legacy-badge';
        badge.textContent = p.value ?? '';
        return badge;
      },
    },
    { field: 'warehouse', headerName: 'Warehouse', width: 108 },
    {
      field: 'price',
      headerName: 'Price',
      type: 'rightAligned',
      width: 108,
      valueGetter: (p) => (p.data ? Number(p.data.price.toFixed(2)) : 0),
      valueFormatter: (p) => `$${Number(p.value ?? 0).toFixed(2)}`,
    },
    {
      field: 'deltaPct',
      headerName: 'Delta',
      type: 'rightAligned',
      width: 102,
      cellRenderer: (p: { value: number }) => {
        const v = Number(p.value ?? 0);
        const span = document.createElement('span');
        span.className = v >= 0 ? 'val-up' : 'val-down';
        span.textContent = `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
        return span;
      },
    },
    { field: 'stock', headerName: 'Stock', type: 'rightAligned', width: 96 },
    {
      field: 'reorderRisk',
      headerName: 'Risk',
      width: 104,
      // Intentionally un-memoized recalculation on every render pass in legacy mode
      valueGetter: (p) => {
        if (!p.data) return 'Low';
        const days = p.data.velocityPerDay > 0 ? p.data.stock / p.data.velocityPerDay : 999;
        return days < 5 ? 'Critical' : days < 14 ? 'Watch' : 'Low';
      },
      cellRenderer: (p: { value: string }) => {
        const el = document.createElement('span');
        el.className =
          p.value === 'Critical' ? 'risk-crit' : p.value === 'Watch' ? 'risk-watch' : 'risk-low';
        el.textContent = p.value;
        return el;
      },
    },
    {
      field: 'velocityPerDay',
      headerName: 'Vel/day',
      type: 'rightAligned',
      width: 96,
      valueFormatter: (p) => `${Number(p.value ?? 0).toFixed(1)}`,
    },
    {
      field: 'marginPct',
      headerName: 'Margin',
      type: 'rightAligned',
      width: 96,
      valueFormatter: (p) => `${Number(p.value ?? 0).toFixed(1)}%`,
    },
    { field: 'updatedAt', headerName: 'Updated', width: 120 },
  ];
}

function buildOptimizedColumns(): ColDef<SkuRow>[] {
  return [
    { field: 'sku', headerName: 'SKU', width: 120, pinned: 'left' },
    { field: 'product', headerName: 'Product', minWidth: 190, flex: 1.4 },
    { field: 'category', headerName: 'Category', width: 130 },
    { field: 'warehouse', headerName: 'Warehouse', width: 108 },
    {
      field: 'price',
      headerName: 'Price',
      type: 'rightAligned',
      width: 108,
      enableCellChangeFlash: true,
      valueFormatter: (p) => `$${Number(p.value ?? 0).toFixed(2)}`,
    },
    {
      field: 'deltaPct',
      headerName: 'Delta',
      type: 'rightAligned',
      width: 102,
      enableCellChangeFlash: true,
      cellClass: (p) => (Number(p.value ?? 0) >= 0 ? 'val-up' : 'val-down'),
      valueFormatter: (p) => {
        const v = Number(p.value ?? 0);
        return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
      },
    },
    {
      field: 'stock',
      headerName: 'Stock',
      type: 'rightAligned',
      width: 96,
      enableCellChangeFlash: true,
    },
    {
      field: 'reorderRisk',
      headerName: 'Risk',
      width: 104,
      enableCellChangeFlash: true,
      cellClass: (p) =>
        p.value === 'Critical' ? 'risk-crit' : p.value === 'Watch' ? 'risk-watch' : 'risk-low',
    },
    {
      field: 'velocityPerDay',
      headerName: 'Vel/day',
      type: 'rightAligned',
      width: 96,
      valueFormatter: (p) => `${Number(p.value ?? 0).toFixed(1)}`,
    },
    {
      field: 'marginPct',
      headerName: 'Margin',
      type: 'rightAligned',
      width: 96,
      valueFormatter: (p) => `${Number(p.value ?? 0).toFixed(1)}%`,
    },
    { field: 'updatedAt', headerName: 'Updated', width: 120 },
  ];
}

@Component({
  selector: 'app-perf-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="gridbox" #host role="region" aria-label="50,000-row SKU performance grid"></div>`,
})
export class PerfGrid implements AfterViewInit, OnDestroy {
  readonly mode = input.required<GridMode>();
  readonly initialRows = input.required<SkuRow[]>();
  readonly quickFilter = input<string>('');
  readonly activeCategory = input<CategoryName | 'All'>('All');

  readonly updateMeasured = output<number>();
  readonly offscreenChange = output<boolean>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private api?: GridApi<SkuRow>;
  private activeMode?: GridMode;
  private cleanupVisibility?: () => void;

  constructor() {
    effect(() => {
      const nextMode = this.mode();
      if (!this.hostReady()) return;
      if (nextMode !== this.activeMode) {
        const rows = untracked(() => this.initialRows());
        this.initGrid(nextMode, rows);
      }
    });

    effect(() => {
      const rows = this.initialRows();
      if (!this.api) return;
      this.api.setGridOption('rowData', rows);
    });

    effect(() => {
      const filter = this.quickFilter();
      this.api?.setGridOption('quickFilterText', filter);
    });

    effect(() => {
      this.activeCategory();
      this.api?.onFilterChanged();
    });
  }

  ngAfterViewInit(): void {
    this.initGrid(this.mode(), this.initialRows());
    this.setupOffscreenPauseObserver();
  }

  ngOnDestroy(): void {
    this.cleanupVisibility?.();
    this.api?.destroy();
  }

  applyTick(updatedRows: SkuRow[], fullRows: SkuRow[]): number {
    if (!this.api) return 0;
    const t0 = performance.now();
    if (this.activeMode === 'after') {
      this.api.applyTransactionAsync({ update: updatedRows });
    } else {
      // Classic unoptimized pattern: replacing entire rowData array without getRowId
      this.api.setGridOption('rowData', fullRows.slice());
    }
    const elapsed = Number((performance.now() - t0).toFixed(2));
    this.updateMeasured.emit(elapsed);
    return elapsed;
  }

  exportCsv(): void {
    this.api?.exportDataAsCsv({ fileName: `ag-grid-perf-${this.activeMode ?? 'after'}.csv` });
  }

  private hostReady(): boolean {
    try {
      return Boolean(this.host()?.nativeElement);
    } catch {
      return false;
    }
  }

  private initGrid(mode: GridMode, rows: SkuRow[]): void {
    this.api?.destroy();
    this.activeMode = mode;

    const isAfter = mode === 'after';
    this.api = createGrid<SkuRow>(this.host().nativeElement, {
      theme,
      columnDefs: isAfter ? buildOptimizedColumns() : buildLegacyColumns(),
      defaultColDef: {
        sortable: true,
        filter: true,
        resizable: true,
      },
      rowData: rows,
      getRowId: isAfter ? (p) => p.data.sku : undefined,
      animateRows: !isAfter,
      asyncTransactionWaitMillis: isAfter ? 50 : undefined,
      quickFilterText: untracked(() => this.quickFilter()),
      isExternalFilterPresent: () => untracked(() => this.activeCategory()) !== 'All',
      doesExternalFilterPass: (node) => {
        const cat = untracked(() => this.activeCategory());
        return cat === 'All' || node.data?.category === cat;
      },
      rowHeight: isAfter ? 36 : 42,
      suppressCellFocus: false,
    });
  }

  private setupOffscreenPauseObserver(): void {
    const el = this.host().nativeElement;
    if ('contentVisibility' in document.documentElement.style) {
      const handler = (event: Event) => {
        const skipped = Boolean((event as Event & { skipped?: boolean }).skipped);
        this.offscreenChange.emit(skipped);
      };
      el.addEventListener('contentvisibilityautostatechange', handler);
      this.cleanupVisibility = () =>
        el.removeEventListener('contentvisibilityautostatechange', handler);
      return;
    }

    if (typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            this.offscreenChange.emit(!entry.isIntersecting);
          }
        },
        { rootMargin: '200px' },
      );
      observer.observe(el);
      this.cleanupVisibility = () => observer.disconnect();
    }
  }
}
