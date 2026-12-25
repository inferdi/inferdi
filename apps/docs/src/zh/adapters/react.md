# React 适配器

`@inferdi/react` 让 React 使用容器。`@inferdi/react/scopes` 让 React 管理作用域的生命周期。

## 安装

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

需要 React 19 系列中的 `19.2.0` 或更高版本。适配器不导入 `react-dom`，应用可以继续自行选择 renderer。 经典 SSR 支持 Node.js 16+。TypeScript 需要 5.2 或更高版本。 托管作用域的 Provider 使用 React 19.2 引入的 `useEffectEvent`。

从 JSR 安装时，由于 [JSR 不支持 peer dependencies](https://github.com/jsr-io/jsr/issues/880)，React 会成为普通依赖。更改版本时可能残留第二份 React，导致 `Invalid hook call`。使用 pnpm 10 时，在根目录的 `package.json` 中通过 `pnpm.overrides` 指定应用使用的 React 版本，并确保与 `react-dom` 的版本一致。

```json
{
  "pnpm": {
    "overrides": {
      "react": "19.2.8"
    }
  }
}
```

更新配置后，运行 `pnpm install`。

## 绑定精确的容器类型

请在模块作用域声明 binding。每次调用都会为一个精确的 InferDI graph type-state 创建一个 React context。

<<< ../../../snippets/react.tsx#binding

缺少 scope inputs 的根容器 binding 不能接收已经细化的子 scope。请根据提供这些 inputs 的函数的精确 return type 创建另一个 binding。

## 外部 providers

`Provider` 公开由调用方拥有的容器，并且永远不会释放它。它适用于应用根容器、服务器创建的 request scope 和测试 fixture。

<<< ../../../snippets/react.tsx#external

替换 `container` 遵循普通 React context 语义。嵌套 provider 使用最近的容器。Bootstrap 或请求代码负责在 unmount 或 stream 结束后执行 disposal。

## 服务 hooks 与 Suspense

`useService` 接受已就绪的同步 singleton 和 scoped 键。`useAsyncService` 与 `useAsyncServices` 接受已就绪的声明式 async 键或 sync/async 混合键，并把稳定缓存的 Promise 传给 React `use`。

<<< ../../../snippets/react.tsx#async

Tuple hook 会在第一次 suspend 前启动所有服务。Rejected service 会进入最近的 Error Boundary。Transient 键会被类型系统拒绝，因为 render 重试可能创建 React 无法拥有的实例；请在事件或 Effect 中解析它们。

## 服务端渲染

完整 classic SSR 应由 HTTP handler 拥有精确且已细化的 request scope：

<<< ../../../snippets/react.tsx#ssr

HTTP 集成必须在 stream 完成或连接断开后停止 render 并释放 scope。容器不会被序列化进 HTML。React Server Components 和 Next.js 专用 lifecycle helpers 不属于此包。

如果准备成功后才能使用作用域，请在应用代码中创建并完成准备。将就绪的作用域交给普通 `Provider`，并在应用使用结束后释放它。

## 托管子 scope

客户端子树需要拥有自己的作用域时，导入 `inferdiReactScope` 并传入同步工厂。`ScopeProvider` 会在提交后的 Effect 中创建作用域，并在替换或卸载时调用 `scope.dispose()`。

<<< ../../../snippets/react.tsx#managed

托管 scope 不能跳过 disposal。如果工作需要比组件存活更久，请在 React 外创建并拥有 scope，再将它传给 `Provider`。

## 身份与 teardown

父容器对象和 `scopeKey` 共同定义 managed generation。`input` 是该 generation 真正启动时读取的数据 snapshot。只改变 `input` 不会重新创建或更新 scope。

`scopeKey` 变化时，同一个 provider 会在旧作用域释放期间显示 fallback。React 的 `key` 则会重新挂载 provider，并创建独立的队列。

托管的子作用域会先于祖先释放。已经过时的排队请求会被跳过。实际启动的作用域读取最近一次提交的 `input`。

## Strict Mode 与 Activity

适配器不会在 render、lazy state initialization 或模块加载期间创建 scope。Strict Mode 的 Effect replay 会创建不同的 generation，并在创建第二个之前等待第一个完成 disposal。

React `Activity` 隐藏内容时会断开 Effects 并结束 managed generation，即使 React 仍保留组件状态。再次显示时会创建新 generation。如果 scope 必须跨隐藏阶段存活，请把外部 `Provider` 放在该边界之外。

Managed Effects 不会在服务器运行。`ScopeProvider` 在服务器和第一次 hydration render 中只输出 fallback，然后在 client commit 后创建 scope。

绑定的浅拷贝保留同一个 `useContainer` 函数和清理顺序。受管理的子作用域先于父作用域完成清理。外部 `Provider` 的容器仍由调用方管理。

## 错误

工厂错误会进入最近的 Error Boundary。释放错误交由同步的 `onDisposeError` 回调或 `console.error` 处理。要异步上报，可以在回调里调用 `void reportCleanupError(error)`。
