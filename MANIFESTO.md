# InferDI Manifesto

**The dependency graph is the type.**

InferDI is a TypeScript dependency injection container built on a simple idea: runtime flexibility should not come at the expense of static guarantees. Dependency injection should make application architecture easier to reason about, not introduce another layer of hidden behavior.

## 1. Type safety by design

The compiler should understand the dependency graph before the application runs. InferDI carries service types, dependencies, lifetimes, asynchronous initialization and scope readiness through its public API.

Missing dependencies, conflicting registrations, incompatible constructor arguments and invalid lifetime relationships should be caught at the point where they are introduced, whenever TypeScript can express the rule reliably.

Type safety must also be practical. Stronger guarantees should not come at the cost of unusable inference or an unresponsive IDE. When the compiler cannot establish a fact, InferDI should not pretend that it can.

## 2. Explicit over implicit

Dependencies are declared through ordinary TypeScript: constructors, factories, keys and dependency tuples. There are no decorators, metadata reflection, automatic discovery or required compiler transformations.

The graph can be composed at runtime using ordinary application code. Modules describe their requirements and outputs; scopes receive their inputs explicitly. Dynamic composition does not justify claiming that an uncertain registration is statically available.

Asynchronous initialization is part of the graph, not an accidental property of a returned value. `get()` remains synchronous, while `getAsync()` resolves both synchronous and declaratively asynchronous services. Lazy dependencies defer resolution without bypassing lifetime or readiness rules.

Explicitness makes dependencies visible, behavior predictable and architectural decisions reviewable.

## 3. One contract, two runtimes

InferDI separates execution from diagnostics. Development and production implement the same application contract and preserve the behavior of valid graphs, but optimize for different goals.

- **Development** helps developers identify observable DI violations as early and precisely as possible. Reliable diagnostics take priority over runtime cost.
- **Production** executes a validated graph with minimal overhead. It retains the mechanisms needed for correct resolution and resource management, without carrying development-only diagnostics or test overrides.

Development is not a different programming model. Applications should exercise their composition and lifecycle in development, then rely on the same contract in production. Production is not intended to diagnose arbitrary violations of that contract.

## 4. Performance is an architectural property

A DI container should add as little work as possible between requesting a service and receiving it. A local production cache hit needs just one `Map.get()` and no registry lookup; cached asynchronous initialization preserves Promise identity rather than introducing unnecessary wrappers.

The core has zero runtime dependencies. CPU time, memory, allocations, startup cost, bundle size and compiler responsiveness all matter. Optimizations should be supported by measurements, not assumptions.

A small bundle is valuable, but not if achieving it sacrifices correctness, predictable performance or architectural simplicity. Simplicity means keeping only the mechanisms that earn their place.

## 5. Lifetimes define ownership

Singleton, scoped and transient lifetimes express architectural constraints, not just caching strategies. A singleton must not directly depend on a scoped or transient service.

Ownership is explicit. Cached class and factory results belong to their cache owner; supplied values, test overrides and transient results remain externally owned. A disposable resource must not be owned by multiple containers.

Disposal is local and deterministic. Each container releases its own resources, without implicitly closing its ancestors or descendants. Asynchronous teardown waits for owned initialization; synchronous teardown does not start extra asynchronous work to conceal misuse.

The application decides when its lifecycle boundaries begin and end. InferDI manages the resources entrusted to it within those boundaries.

## 6. Strict within clear boundaries

InferDI is responsible for its DI contract, not for the correctness of arbitrary application code. It does not validate domain values, infer business intent or repair invalid graphs.

TypeScript is structurally typed: compatible service types do not prove that the selected dependency is semantically the one the developer intended. Deliberate type assertions, `any` and fabricated graph types remain the caller's responsibility. Development can diagnose resulting observable DI violations, but it does not reconstruct discarded type information.

Runtime diagnostics also have limits. Arbitrary asynchronous continuations, indirect Promise waits and some resource ownership transfers cannot be observed reliably without changing behavior or introducing disproportionate complexity. Such limits must be transparent. InferDI favors accurate diagnostics over speculative detection and does not compromise valid programs to catch unsupported misuse.

The core is a dependency injection container, not an application framework, context propagation system, AOP engine or graph-analysis platform. Framework integration and specialized tooling belong outside production resolution, with their own explicit responsibilities.
