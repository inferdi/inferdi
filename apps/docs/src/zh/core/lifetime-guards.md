# 生命周期

InferDI 提供三种生命周期：

| 种类 | 创建时机 | 缓存于 | 由容器释放 |
| --- | --- | --- | --- |
| `singleton` | 每个拥有它的容器创建一次 | 拥有它的容器 | 是 |
| `scoped` | 每个子作用域创建一次 | 子作用域 | 是 |
| `transient` | 每次解析都创建 | 从不缓存 | 否 |

在 `createScope()` 返回的子作用域中解析 `scoped` 服务。从根容器读取时，开发运行时会报告 `SCOPE_REQUIRED`。子作用域存续期间，父作用域或中间作用域仍可注册空闲键。

## 生命周期规则

单例不能直接依赖 `scoped` 或 `transient` 服务。单例只创建一次并在每个请求间共享，因此如果它捕获了一个作用域级的值——当前请求的上下文、用户或事务——那么这一个请求的状态就会悄无声息地泄漏到所有其他请求中。InferDI 让这种边界情况在类型系统中无法被表达出来，而不是把它留给代码评审。

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class RequestContext {
  readonly requestId = 'req-1'
}

class UserService {
  constructor(readonly request: RequestContext) {}
}

new Container()
  .registerClass('request', RequestContext, [], 'scoped')
  .registerClass('users', UserService, ['request'], 'singleton') // [!code error]
```

开发运行时检查同一棵树中的同步循环及生命周期违规，包括缓存命中的短生命周期服务。通过 `getAsync()` 解析声明为异步的服务。

声明的作用域输入属于 scoped 依赖。读取请求、认证上下文、租户或任务载荷的服务应注册为 `scoped` 或 `transient`；编译器会在运行前拒绝 singleton 消费方。参见[作用域输入](./scope-inputs)。

<!-- Preserve deep links from before the container-option sections moved -->
<h6 id="默认运行时检查" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="fast-true" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
