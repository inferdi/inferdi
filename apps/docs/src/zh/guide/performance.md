---
description: "比较 InferDI 生产和开发运行时的 13 项 DI 操作。查看原始数据、测量方法和复现命令。"
---

<script setup>
import BenchmarkResults from '../../../.vitepress/theme/BenchmarkResults.vue'

const labels = ["读取缓存单例", "解析瞬态服务", "深图（10 层）", "宽图（4 个依赖）", "宽图（10 个依赖）", "注册", "首次解析", "创建作用域", "首次解析作用域服务", "读取缓存的作用域服务", "同步清理", "异步清理", "惰性解析"]
</script>

# 性能

## 记录结果

2026 年 12 月 7 日的基准测试中，读取缓存单例的中位耗时为**生产环境 4.033 ns/op**、**开发环境 27.912 ns/op**。测试使用 InferDI 7.0.0 构建后的 ESM 入口。开发运行时也会诊断缓存读取中的违规操作。生产运行时命中本地缓存时，一次 `Map.get()` 就能返回值。

## 基准测试套件

计时前先验证单例和作用域实例的身份、瞬态实例的重新创建、惰性解析以及清理协议。每轮的八个测试对象都在新的 Node 进程中运行。八轮组成一个平衡拉丁方，轮换进程位置和相邻的前序对象。Tinybench 2.9.0 对每个场景预热 50 ms，测量 100 ms。每轮把批次耗时的中位数除以批次大小。表格汇总各轮的中位数和中位数绝对偏差 (MAD)。

环境为 Node.js 24.22.2、pnpm 10.34.5、Intel Core i5-10400F 和 x64 WSL2（Linux 6.18.58.1）。测试在带本地改动的提交 `574ea6c38e0d53e50b648a8a9671f1f509f20dfc` 上执行。JSON 记录了环境和全部测量数据。

对比对象包括 InversifyJS 8.2.3、Awilix 13.0.5（PROXY 与 CLASSIC）、TSyringe 4.10.0、TypeDI 0.10.0 和 Typed Inject 5.0.0。注册场景测量构建一个完整的新图（InferDI 注册 29 个类）。TypeDI 在导入时执行装饰器定义，不纳入计时。首次解析从已配置的图中创建四个单例。瞬态服务和宽图使用已创建的单例依赖，深图创建十个瞬态对象。惰性解析读取缓存中的消费者，再通过已有包装器读取缓存中的目标。

InversifyJS 和 Typed Inject 在创建子作用域时注册作用域服务，这项工作计入作用域创建时间。首次解析作用域服务复用已准备的作用域和已初始化的根日志服务，再次解析使用作用域缓存。每次清理关闭一个含单个可释放服务的作用域，不涉及 I/O。同步和异步 API 分行比较。N/A 表示该操作在当前条件下未纳入对比。

<BenchmarkResults
  locale="zh"
  :labels="labels"
  scenario="场景"
  caption="中位数 ± MAD（ns/op）以及相对该行最低中位数的倍数"
  chart="中位耗时（ns/op），越低越快。"
  download-label="原始数据"
/>

本次测量的 13 个场景中，生产运行时的中位数均为最低。多个场景里，开发运行时慢于其他容器。以十层图为例，InversifyJS 为 364.82 ns/op，InferDI 生产为 262.15，开发为 1,441.9。读取作用域缓存时，Typed Inject 的 7.883 ns/op 接近 InferDI 生产的 6.324 ns/op。进程调度、JIT 和垃圾回收都可能改变小幅差距。MAD 描述轮次之间的离散程度。

长期运行的进程可能只注册一次，之后主要读取缓存单例。一次请求可能包含创建作用域、首次解析和清理。选择与你的使用方式相符的数据，再分析应用中的框架、服务代码和 I/O。测试没有综合评分。

## 选择运行时 {#fast-true}

npm 根入口在加载器启用 `development` 条件时选择开发运行时，默认选择生产运行时。JSR 根入口使用生产运行时。请在开发环境验证组装、动态分支和清理，再以生产运行时部署同一份代码。参见[开发版与生产版](./runtime-selection)。

## 热路径的小细节

### transient 服务的构造

对于同步类，显式依赖元组给出解析顺序。生产运行时会直接调用最多有七个依赖的构造函数，更长的签名使用 `Reflect.construct`。所有者决定实例存在哪个缓存、由哪个容器释放。缓存初始化时，并发调用可以获得同一个原生 Promise。

### 生产包大小 {#键的表示方式}

当前生产 ESM 入口**最小化后为 9,021 B，gzip 后为 3,210 B**。独立的大小检查使用 esbuild 0.28.1，目标为 Node 16，启用 tree shaking 和最小化，省略 source map 与许可证注释。Node zlib 以 gzip 级别 9 压缩。此大小指应用打包前的核心入口。

## 在本地复现

下载原始数据并运行报告生成器即可复现表格。公开基准测试会在独立工作区内使用冻结的 lockfile 采集新样本。已记录的运行包含本地改动，耗时会随代码版本和机器变化。 [基准测试方法](https://github.com/inferdi/inferdi/blob/main/benchmarks/README.md#measurement-method)

```bash
corepack pnpm run benchmarks:report -- results/public-2026-12-07T12-40-34-447Z.json
corepack pnpm run benchmarks:public
corepack pnpm run test:bundle-size
```
