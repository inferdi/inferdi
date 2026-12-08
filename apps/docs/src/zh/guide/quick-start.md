---
description: "安装 InferDI，解析第一个带类型的服务，添加请求作用域，并配置开发和生产运行时。"
---

# 快速开始

创建一个用户目录，按键获取它，再为每个请求提供独立的上下文。

## 安装

::: code-group

```bash [pnpm]
pnpm add @inferdi/inferdi
```

```bash [npm]
npm install @inferdi/inferdi
```

```bash [yarn]
yarn add @inferdi/inferdi
```

:::

请使用 TypeScript 5.2 或更新版本。Bun 和 Deno 的命令见[安装](./installation)。

## 构建依赖图

在 `quick-start-sync.ts` 中注册姓名映射，并在依赖元组中指定它的键。InferDI 会把这张映射传给 `UserDirectory` 的构造函数。

<<< ../../../snippets/quick-start-sync.ts#graph

## 获取带类型的服务 {#解析服务}

把以下代码加到同一个文件。TypeScript 根据键 `'users'` 推断出 `UserDirectory` 类型。用你的 TypeScript 工具链运行文件，调用会打印 `Ada`。

<<< ../../../snippets/quick-start-sync.ts#resolve

试着把注册时的依赖元组改成 `['userName']`。依赖图里的键是 `'userNames'`，因此编辑器或 `tsc` 会在注册处报错。

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class UserDirectory {
  constructor(private readonly names: ReadonlyMap<string, string>) {}
}

new Container()
  .registerValue('userNames', new Map([['u1', 'Ada']]))
  .registerClass('users', UserDirectory, ['userName']) // [!code error]
```

继续之前，把元组改回 `['userNames']`。

## 共享目录，隔离请求 {#选择生命周期}

让 `'users'` 使用默认的 `singleton` 生命周期。即使从子作用域读取，也会复用同一个目录。请求 ID 随请求变化，把它声明为作用域输入，再用 `scoped` 让每个请求作用域拥有自己的 `RequestUsers` 实例。

将以下代码保存为 `quick-start-scope.ts`，放在第一个文件旁边。

<<< ../../../snippets/quick-start-scope.ts

`await handle('req-1', 'u1')` 返回 `{ requestId: 'req-1', name: 'Ada' }`。即使请求处理抛出异常，`finally` 也会关闭子作用域。返回的数据在作用域关闭后仍可使用。共享目录归根容器所有，应用关闭时再关闭根容器。如果每次解析都需要新实例，就使用 `transient`。[作用域输入](../core/scope-inputs) · [作用域与资源释放](../core/scopes)

## 启用开发诊断

使用 npm 包和本例中的根入口时，运行 `node --conditions=development dist/main.js` 即可开启诊断。关于如何验证依赖图并为部署选择生产版，参见[开发版与生产版](./runtime-selection)。

## 接入你的应用 {#下一步}

在[组合根](./composition-root)中分离服务定义和组装，或用[框架适配器](../adapters/)接入带类型的作用域。[为什么选择 InferDI](./why-inferdi)介绍了这套工作流程背后的架构。
