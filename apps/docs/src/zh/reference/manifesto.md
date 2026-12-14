---
description: "了解 InferDI 的设计原则：TypeScript 如何检查依赖图，以及容器如何管理作用域和服务的生命周期。"
---

# InferDI 架构宣言

<!-- Preserve fragments from the previous manifesto. -->
<h6 id="inferdi-核心架构宣言" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_1-哲学与承诺" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="使命" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="价值主张" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-不可妥协的支柱" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

**依赖图就是类型。**

InferDI 用 TypeScript 检查应用的依赖组装，并管理实例的生命周期。依赖关系清楚地写在代码中，应用仍可在运行时组合依赖图。

## 1. 在类型中检查依赖图

<h6 id="_2-1-端到端的类型安全" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="类型系统" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

公共 API 在容器类型中记录服务键、类型、依赖、生命周期、异步状态以及作用域是否就绪。只要 TypeScript 能可靠地表示某项规则，就在引入问题的地方报告缺少的依赖、冲突的注册、不兼容的参数或生命周期关系。

类型推断的易用性和编辑器的响应速度同样重要。编译器无法确立的事实会在 API 中保留不确定性。

## 2. 显式组装

<h6 id="_2-2-零装饰器-零反射元数据" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-1-异步模式是类型状态" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-2-作用域就绪性是类型状态" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-3-模块是需求契约" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

通过普通的 TypeScript 构造函数、工厂、键和依赖元组声明依赖。模块列出要求和产出，作用域显式接收输入。在运行时从多个键中选择一个注册时，类型只承诺能确定存在的键。

声明式异步初始化属于依赖图。`get()` 保持同步，`getAsync()` 解析同步及声明式异步服务。惰性依赖推迟解析，并保留生命周期和就绪规则。

## 3. 一份契约，两个运行时

开发运行时尽早定位可观察的 DI 违规，必要时也检查缓存读取。生产运行时执行已经验证的依赖图，保留解析和资源清理需要的机制。

两套实现对有效依赖图提供同样的实例语义、Promise、执行顺序和资源所有权。在开发环境执行组装、动态分支和清理，再用生产运行时部署同一份组装代码。

## 4. 性能来自架构

<h6 id="_2-4-解析热路径保持精简" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-5-零运行时依赖" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="热路径与运行时形态" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="依赖与构建" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

生产运行时命中本地缓存时只执行一次 `Map.get()`，并保留已缓存的初始化 Promise 的身份。核心没有运行时依赖。优化同时考虑 CPU、内存、分配、启动、包体积和编译器响应速度，用测量验证这些改动。

## 5. 生命周期决定所有权

<h6 id="_2-3-生命周期即类型" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-6-释放用于落实所有权" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="生命周期与释放" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

单例不能直接依赖作用域服务或瞬态服务。缓存的类实例和工厂结果归缓存所有者管理。传入的值、测试覆盖和瞬态结果由调用方负责。可释放资源只能有一个缓存所有者。

每个容器只清理自己拥有的资源。异步清理等待所属的初始化完成，同步清理适用于同步资源。应用决定生命周期边界，由容器清理交给它的资源。

## 6. DI 契约的边界

<h6 id="_3-pr-过滤器" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_4-严格控制清单" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="逃逸口与动态使用" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_5-有意识的取舍" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_6-非目标" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

应用决定服务的业务含义并验证领域数据。TypeScript 检查结构是否兼容，调用方负责 `any`、不安全的断言和自造的图类型。开发运行时会诊断由此产生且可以观察到的 DI 违规。

间接等待、任意异步续体和部分所有权转移只能有限地观察。诊断以实际的 DI 操作为依据。框架集成和专用工具独立于核心运行时。
