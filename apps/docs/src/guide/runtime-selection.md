---
description: "Exercise the same InferDI graph with development diagnostics, then select and verify the production runtime in your build."
---

# Development and Production

Both InferDI 7 runtimes implement the same application API and behave the same on valid graphs. Keep service code and container composition shared. Development spends extra time and memory checking DI operations, such as registering a key twice or reading from a closed scope. Production keeps resolution, caching and cleanup with less overhead.

## Exercise your graph in development

TypeScript checks the keys, dependencies and lifetimes it knows from the graph types. Run integration tests with development to check what depends on execution. Cover the configuration branches and modules you deploy, any late registrations, and the reads after startup. For request-scoped services, supply real scope inputs and exercise asynchronous resolution, lazy reads and teardown where your application uses them. Development can report DI violations it observes on those paths. Arbitrary async continuations and indirect Promise waits can limit what it can observe.

This example takes both branches of a module callback. Each run supplies a request ID, resolves an async scoped report and checks that scope teardown closed it. The outer `finally` closes the root.

Save this as `main.ts`.

<<< ../../snippets/runtime/main.ts

In an empty directory with Node.js 16 or newer and npm, install InferDI 7 and TypeScript 5.2 or newer. Copy the files on this page into that directory, then compile and run them.

```bash
npm init -y
npm install '@inferdi/inferdi@^7'
npm install -D 'typescript@^5.2'
```

Save this second file as `collision.ts`. After the first registration, the old `base` reference still has the empty graph type. The second call compiles, and development reports `KEY_COLLISION` when the duplicate registration runs. In application code, carry forward the value returned by each registration and `.use()`.

<<< ../../snippets/runtime/collision.ts

```bash
npx tsc --strict --target ES2022 --module Node16 --lib ES2022,DOM --outDir dist main.ts collision.ts
node --conditions=development dist/main.js
node --conditions=development dist/collision.js
```

The first run prints `Summary: req-1` and `Detailed report: req-2`. The collision example fails with `KEY_COLLISION`. For test fixtures that replace implementations, see [Testing and Overrides](../core/testing).

## Select production for deployment

With the npm package, `@inferdi/inferdi` selects development when the resolver enables the `development` export condition. The default is production, for both ESM and CommonJS. Direct Node execution uses `--conditions=development` or the same flag in `NODE_OPTIONS`. Setting `NODE_ENV` alone leaves Node's export conditions unchanged.

- **With an external dependency**, the deployment loader selects the runtime. In this example, TypeScript leaves a CommonJS package import in the output. Run it with the default Node conditions and check the resolved file from the example directory. Ensure your launch command and `NODE_OPTIONS` omit the `development` condition.
- **With InferDI bundled into the output**, the bundler selects the runtime when it resolves the import. Configure its production resolution to omit the `development` condition. To select the production entry explicitly, resolve the application's container import to `@inferdi/inferdi/production` for the release build, for example with a build-time alias. Check the bundler's dependency report for the production entry and the absence of the development entry. A Node flag at launch only affects imports that the bundle leaves external.

```bash
node -p "require.resolve('@inferdi/inferdi')"
node dist/main.js
```

For this CommonJS example, the path ends in `dist/production.cjs`. The valid graph prints the same two lines in production. Run the same kind of smoke test against the artifact you deploy.

Use `@inferdi/inferdi/development` or `@inferdi/inferdi/production` when you need an explicit runtime. JSR uses production at the root and exposes both subpaths as well, for example `jsr:@inferdi/inferdi/development` in Deno. Both registries expose `/testing` for test overrides. [Installation](./installation)
