# 打包审计台

登记打包审计剖面，记录构建前后各模块的引入链与最终体积分布。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

生产预览运行 `npm run preview`。首页可前往路线图册、产物取证与预算复核或分包方案实测。

- 路线图册可分别打开三段剖面并核对浏览器加载记录。
- 产物取证与预算复核可读取当前构建资源和页面请求记录。
- 分包方案实测可运行依赖路径、产物差异、双语交接、分段报告和制品摘要五种场景。运行记录包含实际浏览器传输字节和业务结果，可选择一笔记录按预算签发并下载回执。
- 依赖路径核对页（`frontend/chunk-trials/path-review.html`，首页导航与分包方案实测页均可进入，根路径 `/path-review.html` 会跳转过去）：
  - 首开与“进入路径复核”之前不请求 `chunk-trials/owner-annotations.json`；进入后整组下载归属注解，一次显示**签发回执路径**（发布复核员）与**监测概览路径**（观测值班员）两条路径的办理人。
  - 选择路径后新增“按路径核对实际加载材料”视图，动态加载该路径材料模块并用 Resource Timing 列出真实传输；每次切换都发起带留痕的归属注解核验请求，迟到响应完成后仍进入“真实传输回查”。
  - 领取签发时快照当前所选路径与已核验归属（切换路径不改写在途办理）；审批与签发前复核为异步流程，提交围栏保证同一路径只有一份已生效原件，晚到的旧办理记为“晚到未生效”并保留各自依据与真实注解请求。
  - 办理台账保存在 `bundle-audit-desk:path-review-ledger-v1`，并镜像到试测台回执键 `bundle-audit-desk:chunk-trial-receipts`；`chunk-trials.html` 的“签发回执列表”可展开核对每条办理的路径依据、注解请求与材料传输，其下方还有跨页传输回查面板。

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 扫描记录 | `scan` | 扫描记录 | 扫描范围、入口文件、依赖深度 |
| 依赖图谱 | `graph` | 依赖图谱 | 根模块、直接依赖、传递依赖 |
| 补丁模块 | `polyfill` | 补丁模块 | 补丁名称、目标API、体积开销 |
| 转译记录 | `transpite` | 转译记录 | 源语法、目标语法、转换次数 |
| 压缩记录 | `minify` | 压缩记录 | 源文件、压缩算法、压缩比例 |
| 资源目录 | `assetdir` | 资源目录 | 目录路径、文件数量、总体积 |
| 类型文件 | `type_only` | 类型文件 | 声明路径、依赖声明、是否剥离 |
| 桶文件 | `barrel` | 桶文件 | 桶路径、重导出数、是否保留 |
| 外部依赖 | `external` | 外部依赖 | 包名、引入方式、打包结果 |
| 副作用模块 | `sidefx` | 副作用模块 | 模块路径、副作用类型、是否保留 |
| 二进制资源 | `binary` | 二进制资源 | 资源路径、原始体积、编码方式 |
| 环境变量 | `environment` | 环境变量 | 变量名、替换值、注入位置 |
| 产物体积 | `assetdir2` | 产物体积 | 产物路径、目标体积、是否通过 |
| 体积预算 | `size2` | 体积预算 | 预算项、设定上限、当前实际 |
| 审计报告 | `report3` | 审计报告 | 报告标题、审计范围、生成时刻 |
| 趋势分析 | `trend` | 趋势分析 | 分析对象、起始版本、终止版本 |
| 优化建议 | `advise` | 优化建议 | 建议对象、优化方向、预估收益 |
| 体积告警 | `alarm` | 体积告警 | 告警项、告警阈值、当前数值 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `bundle-audit-desk:entries` 这一项，或调用 `resetModule(模块)`。
