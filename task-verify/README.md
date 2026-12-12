# 冷启动核账验收

这组脚本把题面中的六项契约转成可重复执行的检查，全部直接调用仓库的 `src/index.ts`：

```sh
bash task-verify/run-checks.sh
```

也可以单独运行：

```sh
node --experimental-strip-types task-verify/acceptance.mjs
node --expose-gc --experimental-strip-types task-verify/memory-bench.mjs --strict
node --expose-gc --experimental-strip-types task-verify/bench.mjs --strict
```

| 题面目标                           | 检查位置                                              | 通过口径                                                                                        |
| ---------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 500 条错并 0 条                    | `acceptance.mjs`、`test/reconcile-accounting.test.ts` | 500 个单号全部唯一；三个相邻 18 位单号按 `bigint` 原样返回                                      |
| 包体 `23503B`、封顶 `28900B`       | `acceptance.mjs`                                      | 紧凑五字段夹具编码后恰为 23503B；字符串单号保守方案为 28503B，仍低于 28900B                     |
| 12MB 缓冲不再被三个小值常驻钉住    | `memory-bench.mjs`、验收内存段                        | 三个未知扩展各自拥有 3B 副本；`arrayBuffers < 5MiB`，不再保留 12MiB backing buffer              |
| 旧扩展显示 `[object Object]`       | `acceptance.mjs`、回归测试                            | 200 个未知扩展样本均可 `String(ext)` 看到类型和完整 payload hex，且 `decode(ext.data)` 还原原值 |
| 断线续收 50 条不重不漏、半截不产出 | `acceptance.mjs`、回归测试                            | 1/2/3/.../1024 字节切块均得到 50 条；模拟前 30 条后重连续收剩余 20 条，顺序和 ID 完全一致       |
| 80 万条编加解性能                  | `bench.mjs --strict`                                  | 默认 80 万单号基准的中位数 `encode+decode <= 390ms`；脚本同时打印只解耗时供对比                 |

库行为说明：默认解码 Int64/Uint64 时，安全整数范围返回 `number`，超出安全范围返回 `bigint`；默认编码 `bigint` 时，安全范围走最短整数格式，超出范围走规范 Int64/Uint64。需要始终使用固定 64 位类型时仍可设置 `useBigInt64: true`。
