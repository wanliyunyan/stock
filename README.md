# 东方财富条件选股

**[改善行业 · 我的股票池](https://wanliyunyan.github.io/stock/#improving)** · [只看池内改善且低估的股票](https://wanliyunyan.github.io/stock/?stage=improved&value=low#improving)

[打开在线选股页面](https://wanliyunyan.github.io/stock/) · [查看每日更新记录](https://github.com/wanliyunyan/stock/actions/workflows/update-active-etf.yml)

从 12 个股票池中选择一个，按财报、估值、分红和现金流指标筛选股票。表格支持排序、近五期合同负债对比和日、周、月 K 线预览。

**每天北京时间 09:00 建池，09:10 仅检查一次是否漏触发。** 建池时不按股价、估值、其他财务指标或财报披露状态剔除股票。开市时动态获取全池数据，休市时优先读取全池静态快照，再应用本地筛选条件。

每天北京时间 16:00 启动全行业周期分析。 [最新行业周期日报](industry/2026-12-31.md) · [历史归档](industry/) · [运行记录](https://github.com/wanliyunyan/stock/actions/workflows/industry.yml)

## 使用方法

1. 在顶部下拉框选择合同负债、主动 ETF 合并持仓或一个指数。默认打开合同负债池。
2. 查看上方的**股票池**数量。它表示应用本地筛选前的样本数，表格只展示符合当前条件的股票。
3. 输入代码、名称或指标范围，表格会立即按已加载的数据筛选。同一次打开页面期间，各股票池分别保留手动修改的条件。
4. 点击**刷新**，保留当前条件并重新查询财务数据和行情。页面不会在后台定时刷新，切回标签页也不会自动发起请求。

加载期间可以切换股票池，筛选条件、刷新和重置按钮暂时禁用。当前股票池加载完成或失败后，控件自动恢复可用。

**想看全部样本？** 点击**重置**可清空搜索和本地数值条件。合同负债模式还需把“当季财报进度”切到“全部披露状态”。重置不会修改合同负债同比、环比的远程查询条件。

## 12 个股票池

每个股票池在 [data/](data/) 下有一份独立的 JSON 文件。点击文件名可查看名单、数据日期或选样时间。

| 股票池 | 样本数量 | 数据文件 |
|---|---:|---|
| 合同负债增长 | 按当日条件确定 | [contract-daily.json](data/contract-daily.json) |
| 主动 ETF 持仓（18 只合并去重） | 随申赎清单变化 | [active-etf.json](data/active-etf.json) |
| 中证国信价值 | 100 | [931052.json](data/931052.json) |
| 中证东方红红利低波动 | 100 | [931446.json](data/931446.json) |
| 中证企业核心竞争力 50 | 50 | [931526.json](data/931526.json) |
| 中证红利增长 | 50 | [932309.json](data/932309.json) |
| 中证全指红利质量 | 50 | [932315.json](data/932315.json) |
| 中证全指自由现金流 | 100 | [932365.json](data/932365.json) |
| 沪深 300 自由现金流 | 50 | [932366.json](data/932366.json) |
| 中证 800 自由现金流 | 50 | [932368.json](data/932368.json) |
| 国证价值 100 | 100 | [980081.json](data/980081.json) |
| 国证自由现金流 | 100 | [980092.json](data/980092.json) |

### 建池规则

**合同负债增长**使用东方财富条件选股。同比和环比增长率的默认下限均为 20%，排除 ST 股、退市股和北交所股票。近五期合同负债数据须完整，当期金额须排在前两位且高于五期平均值。

交易日使用默认接口的托管页面会优先读取北京时间当天、查询条件匹配的合同负债样本。如果样本缺失、过期或校验失败，页面会实时查询。交易日修改同比或环比条件、点击“刷新”、使用自定义接口或直接双击 HTML 文件时，也会实时查询。

**主动 ETF 合并持仓**根据沪深首批 18 只主动 ETF 同一交易日的申购赎回清单（PCF）估算。保留股票数量或现金替代金额大于零的证券，排除申赎现金，再按股票代码去重。取整和现金替代可能导致名单与实际持仓有差异。页面每批查询最多 100 只，进度显示在下拉框旁。

仅在主动 ETF 模式下可设置**主动 ETF 最少出现次数**（1–18）。同一只股票在每只 ETF 中只计一次。默认值 1 保留全部样本，填 3 表示至少出现在 3 只 ETF 中。修改后立即与其他页面条件一起生效，点击“重置”恢复为 1。每日更新时，统计结果按股票代码保存在 `active-etf.json` 的 `holdingCounts` 字段。

**10 个指数**分别保留中证指数和国证指数官方文件中的全部成分股。切换到指数或 ETF 时也会显示合同负债金额、同比和环比，但不应用合同负债建池规则。缺少某项数据时，对应字段显示为 `-`。

## 页面默认筛选条件

| 指标 | 合同负债池 | 指数和主动 ETF 池 |
|---|---|---|
| 当季财报进度 | 本季已披露 | 全部披露状态 |
| 净资产收益率（ROE） | 一季报 ≥ 2.5%，半年报 ≥ 5%，三季报 ≥ 7.5%，年报 ≥ 10% | ≥ 7.5% |
| 毛利率 | ≥ 16% | ≥ 16% |
| 净利率 | ≥ 8% | ≥ 8% |
| 市盈率（动） | ≤ 35 | ≤ 35 |
| 市净率 | ≤ 4.5 | ≤ 4.5 |
| 股息率 | ≥ 2% | ≥ 2% |
| 股息支付率 | 不限 | 不限 |
| 近三年累计净现比 | ≥ 0.5 倍 | ≥ 0.5 倍 |
| 总市值 | 不限 | 不限 |

“本季”以当前股票池中最新的报告期为准。报告期较早或缺少报告期数据的股票归入“本季待披露”。切换披露状态只在本地筛选。

### 累计净现比

累计净现比 = 三期经营活动现金流量净额之和 ÷ 同期合并净利润之和（含少数股东损益）。前两年取年报，当年取最新报告期，年份按北京时间确定。例如最新报告为 2026 年三季报时，使用 2024 年报、2025 年报和 2026 年三季报。

该指标按倍数筛选，填 `1` 表示 1 倍。数据源可能已对金额取整，页面显示两位小数。缺少任一期数据时显示“数据不全”，累计净利润不大于零时显示“不适用”。查询失败时显示“加载失败”。设置净现比范围后，这三类记录均无法通过该项筛选。

## 每日更新和故障处理

[早间建池工作流](.github/workflows/update-active-etf.yml) 每天按北京时间 09:00 调度。若 09:10 仍没有本次运行记录，Cloudflare 补发一次，此后停止。GitHub 调度和页面发布可能延迟，无法保证开盘前完成。无需本地电脑开机。

[更新检查脚本](scripts/plan_updates.py) 按合同负债选样时间、主动 ETF 清单交易日和各指数的核验日期（`checkedOn`）分别判断是否已完成。指数清单允许沿用上一交易日的数据日期。手动运行留空时段可刷新全部股票池。

| 脚本 | 职责 |
|---|---|
| [update_contract.cjs](scripts/update_contract.cjs) | 用无头浏览器复用页面的合同负债规则，保存股票代码、合同负债数据和选样时间 |
| [update_active_etf.py](scripts/update_active_etf.py) | 从上交所获取最新交易日，读取沪深同日的 18 份清单并合并去重 |
| [update_indexes.py](scripts/update_indexes.py) | 逐个核对指数代码、日期、成分股数量和证券代码 |
| [stock_pool.py](scripts/stock_pool.py) | 写入指数和 ETF 名单，拒绝用旧日期覆盖新数据 |

工作流运行 Python 和 Node.js 测试，测试通过后仅提交 `data/` 中有变化的 JSON 文件，再请求 GitHub Pages 构建。某个指数更新失败时保留该指数的旧名单。18 只 ETF 作为一个整体校验，任何一份清单失败都保留上一份合并名单。其他校验通过的数据仍可发布，工作流会标记失败以便排查。

如遇清单披露延迟或发布失败，打开 [Actions 运行记录](https://github.com/wanliyunyan/stock/actions/workflows/update-active-etf.yml)，检查失败步骤。可选 **Run workflow** 在 `main` 分支手动补跑。手动运行通过页面测试后，即使数据没有变化也会请求重新发布。

### 午休与收盘快照

[快照工作流](.github/workflows/market-snapshots.yml) 每周一至周五按下表计划采集。两个工作流都使用 `Asia/Shanghai` 时区。

| 时段 | 计划采集 | 唯一一次漏触发检查 |
|---|---|---|
| 午盘 | 11:30 | 11:40 |
| 收盘 | 15:00 | 15:10 |

每次定时运行都按页面的校验规则逐池检查当日快照。已完成的池跳过，缺失、损坏、名单变化或时段不符的池重新采集。手动运行时将检查时段留空即可全量采集。午盘任务若延迟至 13:00 以后，不会覆盖收盘快照。

### Cloudflare 定时触发

Worker 和 GitHub 在主时间触发，只有 Worker 在十分钟后检查一次。Worker 的 Cron Triggers 用 UTC，GitHub 的规则用上海时区。若本时段已有运行记录，包括排队中、执行中、成功、失败或取消，Worker 不再触发。若没有记录，补发一次后停止。GitHub 原生调度迟到超过窗口或已有更早的同一时段记录时跳过采集。手动运行不受此限制。

1. 在 GitHub 创建细粒度令牌，仓库只选 `wanliyunyan/stock`，仓库权限选 **Actions → Read and write**。
2. 在 Cloudflare 的 `stock` Worker 下添加 **Secret** 类型的 `STOCK_ACTIONS_TOKEN`，或在本地运行 `npx wrangler secret put STOCK_ACTIONS_TOKEN` 后按提示输入。不要把令牌写进代码、配置文件或日志。到期前轮换。
3. 运行 `npx wrangler deploy` 同步代码和定时规则。Worker 没有公开触发接口。检查 Cloudflare 定时事件结果和 [GitHub Actions 记录](https://github.com/wanliyunyan/stock/actions)。Cloudflare 的请求显示为 `workflow_dispatch`，标题含“Cloudflare 补查”，GitHub 原生定时为 `schedule`。

Worker 传入北京时间日期和时段，例如 `2026-12-30/close`。早间、午盘和收盘对应 `morning`、`noon` 和 `close`。工作流拒绝过期日期和不匹配的快照时段。若两个来源都未成功启动，仍可在 Actions 中手动补跑。

[采集脚本](scripts/update_snapshots.cjs) 复用页面的财务指标和行情合并逻辑，为 12 个股票池分别保存筛选前全部股票、财务指标、行情、列信息和上证指数区间对比。各时段保留最近一次成功生成的文件。

| 北京时间 | 默认托管页面的数据来源 |
|---|---|
| 交易日 09:15 至 11:30、13:00 至 15:00 | 动态接口，进入页面、切换股票池或刷新时获取 |
| 交易日 11:30 至 13:00 | 当天的 `snapshots/noon/<池代码>.json` |
| 交易日 15:00 以后及 09:15 以前 | 最近交易日的 `snapshots/close/<池代码>.json` |
| 交易所休市日全天 | 只读最近一次有效收盘快照，切换股票池和手动刷新也不请求实时行情 |

合同负债池使用 `contract.json`，主动 ETF 池使用 `active-etf.json`。页面显示快照生成时间和行情时间。打开的页面在时段变化后自动切换。交易日由 [Worker 交易日历接口](https://stock.88527712pan.workers.dev/api/trading-calendar) 动态判断，优先读取上交所当日标记及上一交易日，日期不符或获取失败时查询深交所月历。Cloudflare 每天北京时间 08:00 自动识别并持久保存当天结果，08:10 仅在缺失时补查。页面和快照任务共享同一份日历。若 08:00 前已有查询，当天直接复用。浏览器按北京时间跨日更新，同日刷新复用本地缓存。两处数据均不可用时优先使用当天缓存，没有缓存则暂读收盘快照，每分钟重试。盘中行情窗口按表内设置，包含开盘集合竞价。休市日跳过午盘和收盘采集，早间建池和行业日报仍按原计划执行。快照缺失或校验失败时提示重试。休市日固定合同负债建池条件，其他财务筛选仍在本地完成。个股 K 线按需加载。

调度、分批拉取和发布需要时间。交易日快照缺失、过期、名单或查询不匹配时，页面回退到动态接口，并每两分钟检查快照是否可用。各批次必须返回完整代码和对应时段的行情时间。东财明确返回缺价的证券仍保留，缺价显示为 `-`。失败的股票池保留原文件，其他成功快照可独立发布。可在交易日午休或当天收盘后手动运行快照工作流补采。

### 行情与接口

- 页面优先展示最新可用数据。行情请求失败或只返回部分股票时，页面会提示更新数量，未确认的数值标记为“未更新”。股息率、估值分位和区间涨跌幅等指标按数据源实际日期展示。
- 选股请求串行执行，间隔至少两秒。支持 Web Locks 的浏览器还会协调同源标签页。遇到东财 `307` 或 HTTP `429` 时，本轮停止查询，不自动重试。如有建议重试时间，请等到该时间再手动刷新。
- 选股请求使用当前浏览器生成并保存的 32 位随机 `fingerprint`。浏览器不持久化选股、财务、行情或 K 线快照。页面与 Worker 的接口请求均禁用 HTTP 缓存。
- 默认接口连接失败或超时时，可检查 `workers.dev` 的代理分流。来源 ID 和来源页面取自东财返回的 `xcId`，缺失时显示 `-` 并链接到东财选股首页。

## 本地预览和测试

在仓库根目录启动静态服务器，访问 [本地页面](http://127.0.0.1:8000/)。

```sh
python -m http.server 8000 --bind 127.0.0.1
```

直接双击 `index.html` 时，浏览器限制读取同目录文件。请用页面文件选择框多选 `data/` 中的指数和 ETF 文件。合同负债池默认直连东方财富实时查询，访问量显示为 `-`。

使用 Node.js 运行 `node --test`。如需手动更新数据，合同负债脚本使用 Node.js 和 Chrome（Windows 使用 Edge），指数及 ETF 脚本使用 Python 3 和 curl。

```sh
npm install --ignore-scripts --no-save --package-lock=false playwright-core@1.66.1
node scripts/update_contract.cjs
python -m pip install xlrd==2.0.2
python scripts/update_indexes.py
python scripts/update_active_etf.py
```

## 部署到 GitHub Pages

1. 将 `index.html` 和整个 `data/` 目录推送至 `main` 分支根目录。需要每日自动更新时，一并提交 `.github/workflows/`、`scripts/` 和 `test/`，并将 `main` 设为默认分支。
2. 在仓库 **Settings → Pages** 中选择从分支发布，指定 `main` 分支和根目录，保存后等待发布完成。
3. 启用 GitHub Actions，确保仓库策略允许工作流使用自带的 `GITHUB_TOKEN` 写入 `main` 和请求 Pages 构建。

## Cloudflare Worker

页面默认使用 `https://stock.88527712pan.workers.dev`。Worker 提供 `/api/stocks` 选股、`/api/quotes` 行情和 `/api/visits` 访问量接口。

通过 [部署配置](wrangler.jsonc) 设置 Worker 名称，默认是 `stock`。安装 Node.js 后，在仓库根目录登录并部署。

```sh
npx wrangler login
npx wrangler deploy
```

访问自己的 Worker 根地址，确认返回的 `ok` 为 `true`。通过 `api` 参数将页面指向该地址，例如 `https://wanliyunyan.github.io/stock/?api=https://your-worker.workers.dev`。页面优先使用 URL 参数，其次使用浏览器保存的地址，最后使用内置默认地址。访问 `?api=` 后重新打开首页即可恢复默认配置。

访问量由 [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/get-started/) 保存。首次部署时 Wrangler 会创建 `VisitorCounter` 命名空间并绑定 `VISIT_COUNTER`。只粘贴 `worker.js` 而未配置绑定时，访问量会显示为 `-`。公开计数器统计页面访问次数（PV），包括刷新、重复访问及机器人请求，无法代表独立访客人数。

请勿将 Cloudflare API Token、账户凭证或其他密钥写入前端、Worker 源码或 Git 仓库。
