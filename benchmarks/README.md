# InferDI comparative benchmarks

How much time does a DI container spend building a graph, resolving services and closing a request scope? This suite measures **13 operations** across six libraries. It runs both InferDI runtimes and both Awilix injection modes separately.

[Compare medians](#median-nsop) · [Relative times](#relative-to-fastest) · [Run the suite](#run-the-suite) · [Interactive results](https://inferdi.com/guide/performance)

## December 7, 2026 results

InferDI 7.0.0 (production and development), InversifyJS 8.2.3, Awilix 13.0.5 (PROXY and CLASSIC), TSyringe 4.10.0, TypeDI 0.10.0 and Typed Inject 5.0.0.

InferDI production recorded the lowest median time in all 13 scenarios. The gap varied by operation. For a cached singleton, InversifyJS took **2.66×** as long as InferDI production. For a warm scoped service, Typed Inject took **1.25×** as long. Only TypeDI and InferDI have comparable synchronous teardown measurements in this suite.

The [raw results](results/public-2026-12-07T12-40-34-447Z.json) include all eight rounds, sample counts, launch order and environment details. The run used Node.js 24.22.2, pnpm 10.34.5 and Tinybench 2.9.0 on an Intel Core i5-10400F under Linux x64 (WSL2). The checkout had local changes, so the recorded commit alone cannot reconstruct the exact source.

## Run the suite

Run these commands from the **repository root**. The benchmark workspace has its own lockfile. Paths passed to its scripts resolve from `benchmarks/`.

### Rebuild the published tables

The reporter reads the saved measurements without running the benchmarks.

```sh
corepack pnpm run benchmarks:report -- results/public-2026-12-07T12-40-34-447Z.json
```

Append `--write` to replace the generated section of this README. The reporter checks the public timing profile, frozen install, built artifacts and balanced process order. Update the dated summary and the [core README](../packages/inferdi/README.md#performance) separately when publishing a new dataset.

### Measure a new build

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run benchmarks:public
```

The public command installs the locked benchmark dependencies, typechecks the suite, builds both InferDI entries and runs the [contract tests](src/precondition/). It then measures eight rounds and prints the path to `results/public-<timestamp>.json`. Use that path with the report command above.

For a quick local check, run `corepack pnpm run benchmarks:install` followed by `corepack pnpm run benchmarks:quick`. This runs one shorter round against source. Use the public profile for comparisons.

## What each scenario measures

The [runner](src/runner/benchmark-round.test.ts) times batches to reduce harness overhead. Each row describes **one operation**. Setup and cleanup for a batch happen outside the timer unless the row measures that work.

| Scenario | One timed operation | Batch |
| --- | --- | ---: |
| Hot singleton resolve | Read a cached root service. | 1,000 |
| Transient resolve | Construct a fresh service with two cached singleton dependencies. | 250 |
| Deep graph (10 levels) | Construct a chain of ten transient objects. | 100 |
| Wide graph (4 dependencies) | Construct a transient with four cached dependencies. | 250 |
| Wide graph (10 dependencies) | Construct a transient with ten cached dependencies. | 100 |
| Registration | Configure a fresh graph without resolving it. InferDI registers 29 classes. | 10 |
| First resolve | Build four singletons in a preconfigured cold graph. | 100 |
| Scope creation | Open a child scope, including any registrations required by the adapter. | 100 |
| First scoped resolve | Construct and cache a scoped service using a warm root logger. | 100 |
| Warm scoped resolve | Read a cached service in the same scope. | 1,000 |
| Sync teardown | Close a prepared scope with one disposable service synchronously. | 100 |
| Async teardown | Await disposal of one prepared scope. The batch closes scopes sequentially. | 100 |
| Lazy resolve | Read a cached consumer and call its lazy wrapper to retrieve a warm singleton. | 1,000 |

### How to read the results

- **Isolation.** Each implementation runs in a fresh Node process per round. A balanced Latin square rotates launch order so every implementation occupies each position once and follows every other implementation once.
- **Timing.** Tinybench warms each scenario for 50 ms and measures for 100 ms. The runner converts the median batch duration to nanoseconds and divides by the batch size.
- **Median and MAD.** The [reporter](scripts/report-benchmarks.mjs) takes the median of the eight round values. Median absolute deviation (MAD) describes the spread around that median. Small gaps can shift between runs.
- **Relative time.** Divide each median by the lowest supported median in its row. A value of 2.00× means twice the time per operation. N/A entries do not affect the ranking.

These fixtures exclude application logic, framework routing and I/O. Compare the operations your application performs most often. For example, a server might register once, open a scope on every request and read the same singleton many times.

### Differences between adapters

The [adapters](src/containers/) implement the same observable graph. Before timing, tests verify dependency identity, scoped reuse and isolation, lazy resolution and the declared disposal paths.

- **Registration.** Module loading and decorator evaluation happen outside the timer. TypeDI defines services at import time, so registration is N/A. TSyringe still registers tokens and lifetimes at runtime.
- **Construction.** Awilix PROXY uses explicit factories for positional constructors. CLASSIC resolves dependencies by parameter name. SWC emits decorator metadata for InversifyJS, TSyringe and TypeDI.
- **Scopes.** InversifyJS and Typed Inject register the scoped service when creating a child. The runner also gives InversifyJS an event-loop turn outside timing to allow collection of temporary graphs held through weak references.
- **Teardown.** InferDI participates in both scenarios. The suite measures TypeDI synchronously and Awilix, TSyringe and Typed Inject asynchronously. The InversifyJS adapter has no equivalent teardown measurement.

<!-- benchmark-report:start -->
## Generated benchmark results

Production artifact result from `results/public-2026-12-07T12-40-34-447Z.json`.

Commit: `574ea6c38e0d53e50b648a8a9671f1f509f20dfc` (dirty workspace)\
Environment: v24.22.2, linux 6.18.58.1-microsoft-standard-WSL2, x64, Intel(R) Core(TM) i5-10400F CPU @ 2.90GHz\
Rounds: 8; central value: median; dispersion: MAD. Lower is better.

### Hot singleton resolve

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 4.033 | 0.000 | 1.00× |
| InferDI (development) | 27.912 | 1.605 | 6.92× |
| InversifyJS | 10.725 | 0.046 | 2.66× |
| Awilix PROXY | 42.852 | 0.184 | 10.63× |
| Awilix CLASSIC | 43.541 | 0.458 | 10.80× |
| TSyringe | 74.109 | 3.621 | 18.38× |
| TypeDI | 75.026 | 0.596 | 18.60× |
| Typed Inject | 43.265 | 0.092 | 10.73× |

### Transient resolve

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 28.232 | 3.116 | 1.00× |
| InferDI (development) | 279.57 | 8.068 | 9.90× |
| InversifyJS | 72.964 | 3.666 | 2.58× |
| Awilix PROXY | 233.37 | 2.748 | 8.27× |
| Awilix CLASSIC | 227.69 | 1.834 | 8.06× |
| TSyringe | 307.07 | 13.016 | 10.88× |
| TypeDI | 538.61 | 0.918 | 19.08× |
| Typed Inject | 129.25 | 3.482 | 4.58× |

### Deep graph (10 levels)

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 262.15 | 5.495 | 1.00× |
| InferDI (development) | 1441.9 | 10.080 | 5.50× |
| InversifyJS | 364.82 | 8.250 | 1.39× |
| Awilix PROXY | 1292.4 | 14.665 | 4.93× |
| Awilix CLASSIC | 1200.8 | 14.665 | 4.58× |
| TSyringe | 1505.3 | 12.375 | 5.74× |
| TypeDI | 4424.3 | 33.688 | 16.88× |
| Typed Inject | 715.89 | 7.790 | 2.73× |

### Wide graph (4 dependencies)

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 51.148 | 1.832 | 1.00× |
| InferDI (development) | 420.92 | 8.616 | 8.23× |
| InversifyJS | 101.56 | 3.482 | 1.99× |
| Awilix PROXY | 340.62 | 3.850 | 6.66× |
| Awilix CLASSIC | 312.39 | 2.384 | 6.11× |
| TSyringe | 461.25 | 12.464 | 9.02× |
| TypeDI | 873.55 | 10.175 | 17.08× |
| Typed Inject | 180.94 | 1.650 | 3.54× |

### Wide graph (10 dependencies)

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 166.37 | 3.665 | 1.00× |
| InferDI (development) | 941.84 | 10.998 | 5.66× |
| InversifyJS | 370.78 | 4.578 | 2.23× |
| Awilix PROXY | 683.81 | 6.420 | 4.11× |
| Awilix CLASSIC | 591.23 | 27.500 | 3.55× |
| TSyringe | 950.08 | 36.205 | 5.71× |
| TypeDI | 2182.5 | 49.040 | 13.12× |
| Typed Inject | 296.99 | 1.380 | 1.79× |

### Registration

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 1970.7 | 27.500 | 1.00× |
| InferDI (development) | 16838.5 | 497.27 | 8.54× |
| InversifyJS | 60474.5 | 925.75 | 30.69× |
| Awilix PROXY | 83702.0 | 2566.5 | 42.47× |
| Awilix CLASSIC | 112252.5 | 2584.9 | 56.96× |
| TSyringe | 4812.3 | 41.200 | 2.44× |
| TypeDI | N/A | N/A | N/A |
| Typed Inject | 3561.1 | 27.500 | 1.81× |

### First resolve

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 537.60 | 12.830 | 1.00× |
| InferDI (development) | 3702.7 | 16.960 | 6.89× |
| InversifyJS | 5936.1 | 129.02 | 11.04× |
| Awilix PROXY | 2111.9 | 78.832 | 3.93× |
| Awilix CLASSIC | 2789.1 | 52.480 | 5.19× |
| TSyringe | 1272.3 | 17.188 | 2.37× |
| TypeDI | 3265.5 | 12.607 | 6.07× |
| Typed Inject | 1159.5 | 17.192 | 2.16× |

### Scope creation

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 84.790 | 1.835 | 1.00× |
| InferDI (development) | 94.870 | 3.665 | 1.12× |
| InversifyJS | 5810.1 | 190.66 | 68.52× |
| Awilix PROXY | 1156.1 | 61.182 | 13.63× |
| Awilix CLASSIC | 1123.3 | 11.915 | 13.25× |
| TSyringe | 395.99 | 13.285 | 4.67× |
| TypeDI | 434.94 | 7.790 | 5.13× |
| Typed Inject | 188.83 | 0.915 | 2.23× |

### First scoped resolve

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 103.58 | 3.660 | 1.00× |
| InferDI (development) | 1505.1 | 26.120 | 14.53× |
| InversifyJS | 2907.1 | 5.037 | 28.07× |
| Awilix PROXY | 334.12 | 5.495 | 3.23× |
| Awilix CLASSIC | 348.32 | 5.040 | 3.36× |
| TSyringe | 386.81 | 11.005 | 3.73× |
| TypeDI | 305.24 | 5.505 | 2.95× |
| Typed Inject | 186.54 | 0.920 | 1.80× |

### Warm scoped resolve

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 6.324 | 0.001 | 1.00× |
| InferDI (development) | 50.140 | 0.550 | 7.93× |
| InversifyJS | 29.332 | 0.321 | 4.64× |
| Awilix PROXY | 80.617 | 3.116 | 12.75× |
| Awilix CLASSIC | 82.084 | 1.925 | 12.98× |
| TSyringe | 79.266 | 4.102 | 12.53× |
| TypeDI | 94.137 | 0.550 | 14.89× |
| Typed Inject | 7.883 | 0.000 | 1.25× |

### Sync teardown

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 101.74 | 0.915 | 1.00× |
| InferDI (development) | 605.43 | 7.330 | 5.95× |
| InversifyJS | N/A | N/A | N/A |
| Awilix PROXY | N/A | N/A | N/A |
| Awilix CLASSIC | N/A | N/A | N/A |
| TSyringe | N/A | N/A | N/A |
| TypeDI | 126.50 | 4.125 | 1.24× |
| Typed Inject | N/A | N/A | N/A |

### Async teardown

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 266.74 | 3.670 | 1.00× |
| InferDI (development) | 1217.7 | 20.398 | 4.57× |
| InversifyJS | N/A | N/A | N/A |
| Awilix PROXY | 830.93 | 20.620 | 3.12× |
| Awilix CLASSIC | 828.63 | 21.537 | 3.11× |
| TSyringe | 1259.4 | 19.245 | 4.72× |
| TypeDI | N/A | N/A | N/A |
| Typed Inject | 683.80 | 5.273 | 2.56× |

### Lazy resolve

| Subject | Median ns/op | MAD ns/op | Relative |
|---|---:|---:|---:|
| InferDI (production) | 14.941 | 0.046 | 1.00× |
| InferDI (development) | 103.35 | 2.154 | 6.92× |
| InversifyJS | 69.343 | 4.904 | 4.64× |
| Awilix PROXY | 118.52 | 2.704 | 7.93× |
| Awilix CLASSIC | 128.70 | 2.063 | 8.61× |
| TSyringe | 171.13 | 8.777 | 11.45× |
| TypeDI | 289.20 | 5.455 | 19.36× |
| Typed Inject | 60.131 | 1.100 | 4.02× |

## Combined benchmark results

### Median ns/op

Median in ns/op.

| Scenario | InferDI (production) | InferDI (development) | InversifyJS | Awilix PROXY | Awilix CLASSIC | TSyringe | TypeDI | Typed Inject |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Hot singleton resolve | 4.033 | 27.912 | 10.725 | 42.852 | 43.541 | 74.109 | 75.026 | 43.265 |
| Transient resolve | 28.232 | 279.57 | 72.964 | 233.37 | 227.69 | 307.07 | 538.61 | 129.25 |
| Deep graph (10 levels) | 262.15 | 1441.9 | 364.82 | 1292.4 | 1200.8 | 1505.3 | 4424.3 | 715.89 |
| Wide graph (4 dependencies) | 51.148 | 420.92 | 101.56 | 340.62 | 312.39 | 461.25 | 873.55 | 180.94 |
| Wide graph (10 dependencies) | 166.37 | 941.84 | 370.78 | 683.81 | 591.23 | 950.08 | 2182.5 | 296.99 |
| Registration | 1970.7 | 16838.5 | 60474.5 | 83702.0 | 112252.5 | 4812.3 | N/A | 3561.1 |
| First resolve | 537.60 | 3702.7 | 5936.1 | 2111.9 | 2789.1 | 1272.3 | 3265.5 | 1159.5 |
| Scope creation | 84.790 | 94.870 | 5810.1 | 1156.1 | 1123.3 | 395.99 | 434.94 | 188.83 |
| First scoped resolve | 103.58 | 1505.1 | 2907.1 | 334.12 | 348.32 | 386.81 | 305.24 | 186.54 |
| Warm scoped resolve | 6.324 | 50.140 | 29.332 | 80.617 | 82.084 | 79.266 | 94.137 | 7.883 |
| Sync teardown | 101.74 | 605.43 | N/A | N/A | N/A | N/A | 126.50 | N/A |
| Async teardown | 266.74 | 1217.7 | N/A | 830.93 | 828.63 | 1259.4 | N/A | 683.80 |
| Lazy resolve | 14.941 | 103.35 | 69.343 | 118.52 | 128.70 | 171.13 | 289.20 | 60.131 |

### Relative to fastest

Relative to the fastest container in each scenario.

| Scenario | InferDI (production) | InferDI (development) | InversifyJS | Awilix PROXY | Awilix CLASSIC | TSyringe | TypeDI | Typed Inject |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Hot singleton resolve | 1.00× | 6.92× | 2.66× | 10.63× | 10.80× | 18.38× | 18.60× | 10.73× |
| Transient resolve | 1.00× | 9.90× | 2.58× | 8.27× | 8.06× | 10.88× | 19.08× | 4.58× |
| Deep graph (10 levels) | 1.00× | 5.50× | 1.39× | 4.93× | 4.58× | 5.74× | 16.88× | 2.73× |
| Wide graph (4 dependencies) | 1.00× | 8.23× | 1.99× | 6.66× | 6.11× | 9.02× | 17.08× | 3.54× |
| Wide graph (10 dependencies) | 1.00× | 5.66× | 2.23× | 4.11× | 3.55× | 5.71× | 13.12× | 1.79× |
| Registration | 1.00× | 8.54× | 30.69× | 42.47× | 56.96× | 2.44× | N/A | 1.81× |
| First resolve | 1.00× | 6.89× | 11.04× | 3.93× | 5.19× | 2.37× | 6.07× | 2.16× |
| Scope creation | 1.00× | 1.12× | 68.52× | 13.63× | 13.25× | 4.67× | 5.13× | 2.23× |
| First scoped resolve | 1.00× | 14.53× | 28.07× | 3.23× | 3.36× | 3.73× | 2.95× | 1.80× |
| Warm scoped resolve | 1.00× | 7.93× | 4.64× | 12.75× | 12.98× | 12.53× | 14.89× | 1.25× |
| Sync teardown | 1.00× | 5.95× | N/A | N/A | N/A | N/A | 1.24× | N/A |
| Async teardown | 1.00× | 4.57× | N/A | 3.12× | 3.11× | 4.72× | N/A | 2.56× |
| Lazy resolve | 1.00× | 6.92× | 4.64× | 7.93× | 8.61× | 11.45× | 19.36× | 4.02× |

### Median ± MAD with relative

Median ± MAD in ns/op; the value in parentheses is relative to the fastest container in that scenario.

| Scenario | InferDI (production) | InferDI (development) | InversifyJS | Awilix PROXY | Awilix CLASSIC | TSyringe | TypeDI | Typed Inject |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Hot singleton resolve | 4.033 ± 0.000 (1.00×) | 27.912 ± 1.605 (6.92×) | 10.725 ± 0.046 (2.66×) | 42.852 ± 0.184 (10.63×) | 43.541 ± 0.458 (10.80×) | 74.109 ± 3.621 (18.38×) | 75.026 ± 0.596 (18.60×) | 43.265 ± 0.092 (10.73×) |
| Transient resolve | 28.232 ± 3.116 (1.00×) | 279.57 ± 8.068 (9.90×) | 72.964 ± 3.666 (2.58×) | 233.37 ± 2.748 (8.27×) | 227.69 ± 1.834 (8.06×) | 307.07 ± 13.016 (10.88×) | 538.61 ± 0.918 (19.08×) | 129.25 ± 3.482 (4.58×) |
| Deep graph (10 levels) | 262.15 ± 5.495 (1.00×) | 1441.9 ± 10.080 (5.50×) | 364.82 ± 8.250 (1.39×) | 1292.4 ± 14.665 (4.93×) | 1200.8 ± 14.665 (4.58×) | 1505.3 ± 12.375 (5.74×) | 4424.3 ± 33.688 (16.88×) | 715.89 ± 7.790 (2.73×) |
| Wide graph (4 dependencies) | 51.148 ± 1.832 (1.00×) | 420.92 ± 8.616 (8.23×) | 101.56 ± 3.482 (1.99×) | 340.62 ± 3.850 (6.66×) | 312.39 ± 2.384 (6.11×) | 461.25 ± 12.464 (9.02×) | 873.55 ± 10.175 (17.08×) | 180.94 ± 1.650 (3.54×) |
| Wide graph (10 dependencies) | 166.37 ± 3.665 (1.00×) | 941.84 ± 10.998 (5.66×) | 370.78 ± 4.578 (2.23×) | 683.81 ± 6.420 (4.11×) | 591.23 ± 27.500 (3.55×) | 950.08 ± 36.205 (5.71×) | 2182.5 ± 49.040 (13.12×) | 296.99 ± 1.380 (1.79×) |
| Registration | 1970.7 ± 27.500 (1.00×) | 16838.5 ± 497.27 (8.54×) | 60474.5 ± 925.75 (30.69×) | 83702.0 ± 2566.5 (42.47×) | 112252.5 ± 2584.9 (56.96×) | 4812.3 ± 41.200 (2.44×) | N/A | 3561.1 ± 27.500 (1.81×) |
| First resolve | 537.60 ± 12.830 (1.00×) | 3702.7 ± 16.960 (6.89×) | 5936.1 ± 129.02 (11.04×) | 2111.9 ± 78.832 (3.93×) | 2789.1 ± 52.480 (5.19×) | 1272.3 ± 17.188 (2.37×) | 3265.5 ± 12.607 (6.07×) | 1159.5 ± 17.192 (2.16×) |
| Scope creation | 84.790 ± 1.835 (1.00×) | 94.870 ± 3.665 (1.12×) | 5810.1 ± 190.66 (68.52×) | 1156.1 ± 61.182 (13.63×) | 1123.3 ± 11.915 (13.25×) | 395.99 ± 13.285 (4.67×) | 434.94 ± 7.790 (5.13×) | 188.83 ± 0.915 (2.23×) |
| First scoped resolve | 103.58 ± 3.660 (1.00×) | 1505.1 ± 26.120 (14.53×) | 2907.1 ± 5.037 (28.07×) | 334.12 ± 5.495 (3.23×) | 348.32 ± 5.040 (3.36×) | 386.81 ± 11.005 (3.73×) | 305.24 ± 5.505 (2.95×) | 186.54 ± 0.920 (1.80×) |
| Warm scoped resolve | 6.324 ± 0.001 (1.00×) | 50.140 ± 0.550 (7.93×) | 29.332 ± 0.321 (4.64×) | 80.617 ± 3.116 (12.75×) | 82.084 ± 1.925 (12.98×) | 79.266 ± 4.102 (12.53×) | 94.137 ± 0.550 (14.89×) | 7.883 ± 0.000 (1.25×) |
| Sync teardown | 101.74 ± 0.915 (1.00×) | 605.43 ± 7.330 (5.95×) | N/A | N/A | N/A | N/A | 126.50 ± 4.125 (1.24×) | N/A |
| Async teardown | 266.74 ± 3.670 (1.00×) | 1217.7 ± 20.398 (4.57×) | N/A | 830.93 ± 20.620 (3.12×) | 828.63 ± 21.537 (3.11×) | 1259.4 ± 19.245 (4.72×) | N/A | 683.80 ± 5.273 (2.56×) |
| Lazy resolve | 14.941 ± 0.046 (1.00×) | 103.35 ± 2.154 (6.92×) | 69.343 ± 4.904 (4.64×) | 118.52 ± 2.704 (7.93×) | 128.70 ± 2.063 (8.61×) | 171.13 ± 8.777 (11.45×) | 289.20 ± 5.455 (19.36×) | 60.131 ± 1.100 (4.02×) |
<!-- benchmark-report:end -->
