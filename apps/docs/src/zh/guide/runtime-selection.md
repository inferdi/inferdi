---
description: "用开发版的诊断检查 InferDI 依赖图，然后为部署选择并验证生产版。"
---

# 开发版与生产版

InferDI 7 的两个运行时共用一套应用 API，对有效依赖图的行为一致。服务代码和容器组装代码可以共用。开发版花费更多时间和内存检查 DI 操作，例如重复注册键，或从已关闭的作用域读取服务。生产版以更低的开销解析依赖、缓存实例并释放资源。

## 在开发版中验证依赖图

TypeScript 根据依赖图的类型检查已知的键、依赖和生命周期。对取决于实际执行的行为，用开发版运行集成测试。覆盖部署时使用的配置分支和模块、延后的注册，以及启动后的服务读取。对于请求级服务，提供作用域输入，并在应用用到的地方测试异步解析、惰性读取和资源释放。开发版能报告这些路径上可观测到的 DI 违规。任意异步续体和间接等待 Promise 都可能限制它能观察到的操作。

这个示例会执行模块回调的两个分支。每次传入请求 ID，异步解析作用域内的报告服务，并检查关闭作用域时是否释放了报告。外层 `finally` 负责关闭根容器。

将示例保存为 `main.ts`。

<<< ../../../snippets/runtime/main.ts

使用 Node.js 16 或更高版本和 npm，在空目录中安装 InferDI 7 和 TypeScript 5.2 或更高版本。把本页的文件复制到该目录，然后编译并运行。

```bash
npm init -y
npm install '@inferdi/inferdi@^7'
npm install -D 'typescript@^5.2'
```

将第二个文件保存为 `collision.ts`。首次注册后，旧引用 `base` 仍然带有空依赖图的类型。第二次调用能够通过编译，开发版会在实际重复注册时报告 `KEY_COLLISION`。在应用代码中，继续使用每次注册及调用 `.use()` 所返回的值。

<<< ../../../snippets/runtime/collision.ts

```bash
npx tsc --strict --target ES2022 --module Node16 --lib ES2022,DOM --outDir dist main.ts collision.ts
node --conditions=development dist/main.js
node --conditions=development dist/collision.js
```

第一次运行输出 `Summary: req-1` 和 `Detailed report: req-2`。第二次运行因 `KEY_COLLISION` 失败。需要在测试中替换实现时，参见[测试与覆盖](../core/testing)。

## 为部署选择生产版

对 npm 包而言，当解析器启用 `development` 导出条件时，从 `@inferdi/inferdi` 导入会选中开发版。ESM 和 CommonJS 默认使用生产版。直接用 Node 启动时，在启动命令或 `NODE_OPTIONS` 中加上 `--conditions=development` 来启用该条件。仅设置 `NODE_ENV` 不会改变 Node 的导出条件。

- **InferDI 保留为外部依赖时**，由部署环境的加载器在启动时选择运行时。在这个示例中，TypeScript 会保留 CommonJS 的包导入。用 Node 的默认条件运行，并在示例目录中检查解析结果。启动命令和 `NODE_OPTIONS` 都应省略 `development` 条件。
- **InferDI 被打包到产物中时**，由打包工具在解析导入时选择运行时。生产构建的解析条件应省略 `development`。也可以在发布构建中显式将应用的容器导入指向 `@inferdi/inferdi/production`，例如通过构建别名。查看打包工具的依赖报告，确认产物包含生产入口且没有开发入口。启动时的 Node 参数只影响保留为外部依赖的导入。

```bash
node -p "require.resolve('@inferdi/inferdi')"
node dist/main.js
```

这个 CommonJS 示例解析出的路径以 `dist/production.cjs` 结尾。有效依赖图在生产版中输出相同的两行。对实际要部署的产物运行同类冒烟测试。

需要显式选择运行时时，请使用 `@inferdi/inferdi/development` 或 `@inferdi/inferdi/production`。JSR 的根入口固定选择生产版，也提供这两个子路径。例如在 Deno 中可用 `jsr:@inferdi/inferdi/development`。两个注册中心都提供 `/testing` 用于测试覆盖。[安装](./installation)
