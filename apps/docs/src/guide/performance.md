---
description: "Benchmark InferDI’s production and development runtimes across 13 DI operations. Compare timings, inspect the raw data, and reproduce the public run."
---

<script setup>
import BenchmarkResults from '../../.vitepress/theme/BenchmarkResults.vue'

const labels = ["Hot singleton resolve", "Transient resolve", "Deep graph (10 levels)", "Wide graph (4 dependencies)", "Wide graph (10 dependencies)", "Registration", "First resolve", "Scope creation", "First scoped resolve", "Warm scoped resolve", "Sync teardown", "Async teardown", "Lazy resolve"]
</script>

# Performance

## Recorded Result

On December 7, 2026, a cached singleton lookup took a median of **4.033 ns/op in production** and **27.912 ns/op in development**. These measurements use the built ESM entries of InferDI 7.0.0. Development can diagnose violations even on cached reads. Production returns a local cache hit with one `Map.get()`.

## Benchmark Suite

The benchmark checks singleton and scoped identity, fresh transient instances, deferred lazy resolution, and the declared disposal protocols before it measures time. All eight subjects run in fresh Node processes in each of eight rounds. A balanced Latin square rotates process positions and immediate predecessors. Tinybench 2.9.0 warms each scenario for 50 ms and measures for 100 ms. Each sample times a batch, and its median is divided by the batch size. The table aggregates those per-round values with the median and median absolute deviation (MAD).

The run used Node.js 24.22.2, pnpm 10.34.5, and an Intel Core i5-10400F on x64 WSL2 (Linux 6.18.58.1). The source was commit `574ea6c38e0d53e50b648a8a9671f1f509f20dfc` with local changes. The JSON records the dirty flag and full timing and environment data.

The comparison includes InversifyJS 8.2.3, Awilix 13.0.5 (PROXY and CLASSIC), TSyringe 4.10.0, TypeDI 0.10.0, and Typed Inject 5.0.0. Registration measures one complete cold graph (29 class registrations in InferDI). TypeDI’s decorator definitions run at import, outside this timer. First resolve constructs four singletons from an already configured graph. The transient and wide scenarios use warm singleton dependencies. The ten-level graph constructs ten transient objects. Lazy resolve reads the cached consumer and calls an existing wrapper for a cached target.

InversifyJS and Typed Inject register a scoped service as part of creating a child, which is included in scope creation time. The first scoped resolve uses a prepared scope and a warm root logger. Warm scoped resolve reuses its cached service. Each teardown closes a prepared scope with one disposable service and no I/O. Sync and async APIs have separate rows. N/A indicates an operation excluded for that subject under these conditions.

<BenchmarkResults
  locale="en"
  :labels="labels"
  scenario="Scenario"
  caption="Median ± MAD (ns/op) and time relative to the lowest median in the row"
  chart="Median ns/op, lower is better"
  download-label="Raw results"
/>

Production has the lowest recorded median in all 13 scenarios. In several rows the development runtime takes longer than other containers. In the ten-level graph, for example, InversifyJS takes 364.82 ns/op, compared with 262.15 in production and 1,441.9 in development. For warm scoped reads, Typed Inject records 7.883 ns/op, close to the production median of 6.324 ns/op. These are isolated fixtures. Small differences can shift when process scheduling, JIT compilation, or GC changes. MAD describes spread across rounds.

A long-lived process may register once and mostly read warm singletons. A request can pay for scope creation, a first scoped resolve, and teardown. Match measurements to your usage, then profile the application with its framework, service code, and I/O. The suite measures individual container operations and has no overall score.

## Runtime selection {#fast-true}

The npm root selects development when the loader enables the `development` condition and production by default. The JSR root selects production. Exercise composition, dynamic branches, and teardown in development, then deploy the same application code with production selected. See [Development and Production](./runtime-selection).

## Small Hot-Path Details

### Transient construction

For synchronous classes, explicit tuples let production resolve keys in order and call constructors directly for up to seven dependencies. Larger signatures use `Reflect.construct`. Ownership determines which cache gets each instance and which container releases it. Native Promises for cached initialization can be returned to concurrent callers with their identity intact.

### Production bundle size {#key-representation}

The current production ESM entry measures **9,021 B minified and 3,210 B gzip**. This standalone size check bundles the entry with esbuild 0.28.1, tree shaking, minification, no source map or legal comments, and a Node 16 target. It compresses the output with Node zlib at gzip level 9. The byte count describes the core entry before your application’s bundler processes it.

## Reproduce Locally

Inspect the exact raw result and run the reporter to reproduce the tables. Run the public benchmark to collect a fresh sample with the isolated workspace and frozen lockfile. The recorded checkout had local changes. Expect timings to vary with the checkout and machine. [Benchmark methodology](https://github.com/inferdi/inferdi/blob/main/benchmarks/README.md#measurement-method)

```bash
corepack pnpm run benchmarks:report -- results/public-2026-12-07T12-40-34-447Z.json
corepack pnpm run benchmarks:public
corepack pnpm run test:bundle-size
```
