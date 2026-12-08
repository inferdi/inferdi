# 错误

以下是开发诊断消息的示例。消息以 `InferDI [KEY_COLLISION]` 一类的代码开头，并可能包含操作、服务键和解析路径。生产运行时保留执行所需的错误，例如查找不到键。请在开发运行时执行应用依赖图，以诊断 DI 契约违规。

| 触发条件 | 消息形态 |
| --- | --- |
| 对缺失的键调用 `.get(k)` | `Key "k" not found` |
| 在已释放的容器上解析 | `Container is disposed (key: "k")` |
| 在已释放的祖先容器上解析 | `Ancestor container is disposed (key: "k")` |
| 释放后调用 `createScope()` | `Cannot create scope from a disposed container` |
| 释放后注册 | `Cannot register on a disposed container (key: "k")` |
| 重复注册同一个键 | `Key "k" is already registered or supplied as a scope input` |
| 注册键与延迟访问键相同 | `Registration key and lazy key both use "k"` |
| 解析继承的服务时遇到子容器中的同名注册 | `Inherited resolution conflicts with local key "k"` |
| 解析继承的服务时遇到同名作用域输入 | `Inherited resolution conflicts with scope input "k"` |
| 从根容器解析 scoped 键 | `Scoped "k" cannot be resolved from the root container. Use createScope().` |
| 违反单例生命周期 | `Singleton "x" cannot depend on scoped "y"...` |
| 同步循环依赖 | `Circular dependency detected: a -> b -> a...` |
| 对异步资源进行同步释放 | `Sync [Symbol.dispose] called on a resource whose .dispose() returned a Promise...` |
| 对缓存的异步初始化进行同步释放 | `Sync [Symbol.dispose] called on a container that cached a Promise from an async factory...` |
| 延迟覆盖 | `Cannot override "k" because it has already been resolved...` |
| 在已释放的容器上覆盖 | `Cannot override on a disposed container (key: "k")` |

同步释放时，InferDI 会尽力观察已缓存的原生 Promise，以及已调用的释放方法返回的原生 Promise 的拒绝。自定义 thenable 不会被启动。

异步释放期间，失败的依赖及其下游注册可能用同一个 `Error` 对象拒绝。InferDI 只报告该对象一次。不同对象仍是 `AggregateError` 中不同的原因，即使消息文本相同。

## 异步工厂之间的循环

开发运行时能在预解析期间发现同步循环，并能报告由可观察的 Promise 采纳形成的等待循环。任意异步续体中的间接等待可能无法观察，即使初始化始终无法完成。可把共享初始化提取为一个更早的依赖来打破循环。

## 适配器清理错误

在响应已产生之后发生的适配器清理错误，绝不会向客户端暴露。它们会被路由到 `onDisposeError` 或适配器的兜底接收器（sink）。

setup 失败的处理方式不同：原始的 setup 错误会被暴露，而在 setup 清理过程中发生的任何清理失败都会被路由到接收器，且不会被聚合进所暴露的错误中。

开发运行时检查同一棵树中的同步循环及生命周期违规，包括缓存命中的短生命周期服务。通过 `getAsync()` 解析声明为异步的服务。

带依赖元组的工厂所收到的解析器会按该次注册声明的依赖检查读取，包括 `await` 后的读取。通过另外捕获的容器发起的读取仍可作为 DI 操作进行检查。开发运行时不一定能确定读取来自哪次异步初始化。
