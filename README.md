# Angular 22 + AG Grid 50k-Row Performance Rescue Demo

**Live Demo:** https://ashithprakas.github.io/ag-grid-perf-demo/

Interactive before-vs-after benchmark built with Angular 22 (zoneless `OnPush`) and AG Grid Community 36, demonstrating how rescuing naive grid patterns eliminates UI stalls on a 50,000-row live streaming dataset.

## What It Compares (Measured Live in Your Browser)
- **Before (Unoptimized):** Full `rowData` array rebinding (`setGridOption('rowData', fullCopy)`), missing `getRowId`, nested DOM `cellRenderer` allocations, un-memoized `valueGetter` calculations, and `animateRows: true`.
- **After (Rescued):** Stable `getRowId`, batched delta updates via `applyTransactionAsync`, zero-allocation `valueFormatter` + CSS `cellClass`, chunked dataset generation (`scheduler.yield()`), and `content-visibility: auto` containment with automatic off-screen stream pausing (`contentvisibilityautostatechange`).

## Local Development & Verification
```bash
npm install
npx ng test --watch=false
npm start
```

Build static bundle for GitHub Pages:
```bash
bash scripts/build_pages.sh ag-grid-perf-demo
```
