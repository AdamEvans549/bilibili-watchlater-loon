# B站稍后再看排序（Loon 插件）

GitHub 仓库：<https://github.com/AdamEvans549/bilibili-watchlater-loon>

把油猴脚本 [BilibiliWatchlaterPlus](https://gitee.com/liangjiancang/userscript/tree/master/script/BilibiliWatchlaterPlus)（原脚本 `source/BilibiliWatchlaterPlus.user.js`，LGPL-3.0）的核心**视频排序**功能移植为 Loon 响应脚本插件。

原理：Loon 通过 MITM 读取 B 站稍后再看列表接口的响应 JSON，按所选规则重排 `data.list` 后交还给 App / 网页，只影响本机显示顺序，不改动 B 站服务器数据。对 App 的分页接口 `/toview/v2/list`，排序方式不是「默认」时脚本会用同一登录态在后台自动拉完后续分页，合并全部条目后**整体排序**并一次性返回（`has_more=false`）；拉取失败则自动回退为只排当前页。

另外，新版插件会在 B 站 App「我的」页 →「更多服务」首位加入固定名 **稍后再看设置** 入口（iPhone 与 iPad 的「我的」页均支持）；点开是由脚本本地响应的设置页，可直接切换 12 种排序或恢复跟随插件参数，选择保存在 Loon 本机持久化存储中。

设置页还提供原版油猴脚本的几个实用功能（仅新版插件）：

- **管理**：自动移除已看开关（加载列表时把 `progress<0` 的已看完条目过滤掉，并用 App 请求里的登录 Cookie 调用 `toview/del` 从服务器移除；未拿到登录态时只在本机列表隐藏并写日志）、清除已看完（`del {viewed:true}`）、清空稍后再看（`clear`）、勾选单条或批量移除；
- **导出**：按自定义模板（默认 `https://www.bilibili.com/video/${ITEM.bvid}`，支持 `${ITEM.title}`/`${ITEM.bvid}`/`${ITEM.aid}` 等字段）生成文本或 JSON，并复制到剪贴板；拉取列表失败时回退到上次缓存的完整列表；
- **批量添加**：选择收藏夹 → 加载视频（关键词筛选）→ 勾选后批量加入稍后再看；
- **移除记录**：自动移除已看、清除已看完、清空、设置页手动移除，以及在 B 站 App「稍后再看」里原生手动删除 / 清空的条目都会记录在本机（最多 300 条）；每条记录都有「加回稍后再看」按钮（调用 `toview/add` 把该视频加回并移出记录，也可全部加回）、单独的「删除」按钮（只删除这一条移除记录，不影响稍后再看列表），点击标题或「看视频」可通过 `bilibili://video/...` 直接跳到对应的 App 视频页；另支持清空记录。

## 文件清单

| 文件 | 说明 |
| --- | --- |
| `BilibiliWatchlaterSort.lpx` | 主插件，适用于 Loon 3.5.1 (983) 及以上（新版 Script 语法） |
| `BilibiliWatchlaterSort-legacy.plugin` | 旧版语法插件，适用于 Loon 3.5.1 (982) 及以下 |
| `bilibili-watchlater-sort.js` | 排序脚本，两版插件共用 |
| `tests/sort.test.js` | 本地 Node 测试（模拟 Loon 运行时） |
| `source/` | 从 Gitee 下载的原油猴脚本与说明，仅供参考，不需要导入 Loon |

## 安装步骤（iOS Loon）

1. **放好排序脚本**
   - 把 `bilibili-watchlater-sort.js` 放进 Loon 的脚本目录：在「文件」App 的 iCloud 云盘 → `Loon` → `Script`（先在 Loon 中开启 iCloud 同步后该目录才会出现），文件名保持不变；
   - 或者把脚本上传到任意 HTTPS 地址，并把插件中的 `script("bilibili-watchlater-sort.js", ...)`（新版）/ `script-path=bilibili-watchlater-sort.js`（旧版）替换成该 URL。
   - 仓库里两版插件默认指向 GitHub 上的脚本：`https://raw.githubusercontent.com/AdamEvans549/bilibili-watchlater-loon/main/bilibili-watchlater-sort.js`。如果当前网络无法访问 GitHub，可把插件里的 URL 换成 jsDelivr 镜像 `https://cdn.jsdelivr.net/gh/AdamEvans549/bilibili-watchlater-loon@main/bilibili-watchlater-sort.js`，或把脚本放到任意 HTTPS 地址后替换 URL。
2. **导入插件**（二选一）
   - Loon **3.5.1 (983) 及以上**：导入 `BilibiliWatchlaterSort.lpx`；
   - Loon **3.5.1 (982) 及以下**：导入 `BilibiliWatchlaterSort-legacy.plugin`。
   - 在线导入（推荐）：在 Loon「配置 → 插件 → 右上角 + → 从 URL 导入」填入 `https://raw.githubusercontent.com/AdamEvans549/bilibili-watchlater-loon/main/BilibiliWatchlaterSort.lpx`（旧版 Loon 用 `BilibiliWatchlaterSort-legacy.plugin`）；无法直连 GitHub 时可用 jsDelivr 镜像 `https://cdn.jsdelivr.net/gh/AdamEvans549/bilibili-watchlater-loon@main/BilibiliWatchlaterSort.lpx`，或把仓库里的插件文件下载/传到 iPhone 后用「从文件导入」。
   - 导入后确认插件处于启用状态（插件会把 `api.bilibili.com`、`app.bilibili.com` 合并进 MITM hostname）。
3. **开启 MITM 并信任证书**：Loon 需开启 VPN/代理与 MITM；首次使用按提示安装并信任 Loon 根证书（系统「关于本机 → 证书信任设置」中打开）。
4. **选择排序方式**（任选其一）：
   - App 内入口（新版插件）：B 站 App →「我的」→「更多服务」→ **稍后再看设置** → 在设置页点选排序；
   - Loon → 配置 → 插件 → **B站稍后再看排序** → 参数 → **排序方式**。
   - 优先级：设置页选择（存于本机持久化存储）> 插件参数 `sort` > 默认（添加顺序）；设置页里点「恢复跟随插件参数」可清除本机选择。修改后重新进入或刷新稍后再看列表即生效。

> 直接通过 Loon MCP 安装到设备时，Loon 只写设备副本、不写 iCloud。建议把 `BilibiliWatchlaterSort.lpx` 用「文件」App 另存到 iCloud 云盘/Loon/Plugins/ 以便以后同步和更新。

> 启用脚本的请求需要 MITM：如果系统未信任 Loon 根证书或未开启 MITM，响应脚本不会被调用。

### 「我的」页内嵌入口的兼容说明

- 新版插件用 **request script** 拦截 `app.bilibili.com/x/v2/account/mine` 及 `app.bilibili.com/x/v2/account/mine/ipad`：脚本先用 `$httpClient` 向 B 站拉取原始响应，再按设备结构处理并返回本地响应给 App。
  - 手机版（`mine` / `%6dine`）：按「哔哩哔哩去广告」插件 mine jq 的同一套清理逻辑处理（删除 `answer`/`live_tip`/`vip_section*`/`modular_vip_section`、置 `vip_type=2`、补全会员状态、重建 4 个入口 + 推荐服务 + 更多服务 3 段 `sections_v2`），再在「更多服务」首位插入排序入口。
  - iPad 版（`mine/ipad`，响应使用 `ipad_sections`/`ipad_upper_sections`/`ipad_recommend_sections`/`ipad_more_sections` 等字段）：**保留原 `ipad_*` 数据结构与顺序**，只在 `ipad_more_sections` 首位插入同结构的入口条目（id 2831、`mng_resource`/`corner_pixel`/`biz_type` 字段齐全），不写入手机版的 `sections_v2`，也不套用去广告插件那套会破坏 iPad「我的」页底栏的旧 jq。
- 之所以不用 Response Script 直接改 mine 响应：去广告插件用 Response Body Rewrite 重写 mine（含 `/mine/ipad`）的 `sections_v2` / `ipad_*`，Loon 规定 Response Body Rewrite 命中时 Response Script 不执行，且其 jq 会覆盖/破坏这些结构（iPad 上即表现为「我的」页底栏被删）。改为 request 阶段本地响应后不进入 response 阶段，去广告的 mine jq 不会生效，也无需改写 URL。
- 如果拉取原始响应失败（网络错误/非 JSON/code≠0），脚本会 `$done({})` 原样放行，App 会按原逻辑加载页面（只是没有排序入口，不影响使用）并输出日志。
- iPad 标签栏兼容：部分去广告插件（如「哔哩哔哩去广告」的 `tab/v2` jq）会把 `app.bilibili.com/x/resource/show/tab/v2` 改写成手机版固定标签（顶部「推荐/热门/动画/影视/直播」、底部只剩「首页/动态/我的」），而 iPad 原版标签是顶部「直播/推荐/热门/追番/影视」、底部「首页/分区/动态/我的」；改写后底部「分区/我的」消失，导致 iPad 无法进入我的页。新版插件在 request 阶段拦截带 iPad UA 的 `x/resource/show/tab/v2`，用原请求头向上游拉取原始响应并原样本地返回，绕开该改写；iPhone / 非 iPad UA 请求直接放行，手机版去广告不受影响。
- 设置页由 request script 本地响应 `https://api.bilibili.com/__watchlater_sort__`，不访问网络；设置入口图标沿用「稍后再看」的图标，id 为 2831。
- 该功能需要新版插件（Loon 3.5.1 (983) 及以上）；旧版 legacy 插件仍只有排序、没有内嵌入口。

## 排序方式

与原油猴脚本的 `Enums.sortType` 一一对应（`↓` 即脚本里的 `:R` 倒序后缀）：

| 显示名 | 内部键 | 规则 |
| --- | --- | --- |
| 默认 | `serial` | 接口返回的原始顺序（添加顺序） |
| 默认↓ | `serial:R` | 原始顺序倒序 |
| 时长 | `duration` | 视频时长（秒）短 → 长 |
| 时长↓ | `duration:R` | 视频时长（秒）长 → 短 |
| 发布 | `pubtime` | 投稿时间（`pubdate`）旧 → 新 |
| 发布↓ | `pubtime:R` | 投稿时间新 → 旧 |
| 进度 | `progress` | 观看进度升序，规则见下 |
| 进度↓ | `progress:R` | 观看进度降序 |
| UP主 | `uploader` | 按 UP 主名称（`owner.name`）`localeCompare` 排序 |
| UP主↓ | `uploader:R` | 按 UP 主名称倒序 |
| 标题 | `vTitle` | 按标题（`title`）`localeCompare` 排序 |
| 标题↓ | `vTitle:R` | 按标题倒序 |

排序细节（与原油猴脚本 `list` 页一致）：

- **进度**：`p = progress < 0 ? duration : progress`；若 `videos > 1 && p > 0` 则取 `duration`，即「已看完」按全片算、多 P 且已看过的按全片算，其余按 `progress`。缺省 `progress` 按 0。
- 数值排序中 `duration`/`pubdate` 缺失按 0 处理；字符串排序缺失按空串处理。
- 比较值相等时保持原有相对顺序（稳定排序）；倒序只翻转比较结果，相等项仍保持原序。
- 字符串比较用 `localeCompare`（iOS 上跟随系统区域设置，中文环境下与网页端一致）。

## 覆盖的接口

响应脚本只匹配稍后再看**列表**接口（`/add`、`/del`、`/clear` 等不会被排序脚本处理）：

- `GET https://api.bilibili.com/x/v2/history/toview`（App / 旧版网页，返回完整列表）
- `GET https://app.bilibili.com/x/v2/history/toview`
- `GET https://api.bilibili.com/x/v2/history/toview/web`（新版网页，分页）
- `GET https://api.bilibili.com/x/v2/history/toview/v2/list`（新版 App「稍后再看」接口，分页，每页约 50 条）

脚本只处理返回 JSON（且包含 `data.list`）的响应；若某个网页接口实际返回 HTML 页面则原样放行。

请求脚本另外处理：设置页 `https://api.bilibili.com/__watchlater_sort__`、设置页内部 API `/__watchlater_sort__/api`（两者本地响应、不发往网络），「我的」页 `app.bilibili.com/x/v2/account/mine`（及 `%6dine` 变体、`/mine/ipad` 与 `/%6dine/ipad` 变体，脚本自行拉取原始响应后本地返回），iPad UA 的标签栏配置接口 `app.bilibili.com/x/resource/show/tab/v2`（脚本拉取原始响应后本地原样返回，iPhone 请求放行），以及 App 原生删除 / 清空稍后再看请求 `POST /x/v2/history/toview/v2/dels`、`POST /x/v2/history/toview/del`、`POST /x/v2/history/toview/clear`（脚本在放行前读取 `resources` / `aid` / `aid_list` / `viewed` 等参数，用缓存列表补齐标题等信息后写入移除记录并清理缓存；原请求内容不改动）。插件中的脚本 URL 带有 `?v=` 版本参数用于刷新 Loon 脚本缓存（当前 `?v=20270102`）。

`$argument` 读取插件参数 `sort`（对象、`sort=xxx` 字符串、JSON 字符串或裸排序名均可）；无法识别的排序名回退到「默认」，并在 Loon 日志输出提示。

## 验证是否生效

1. 在 B 站 App（或网页）打开「稍后再看」并下拉刷新，列表顺序应按所选方式变化（例如选「时长↓」后最长的视频在最上面）。
2. 打开 Loon → 日志，搜索 `[B站稍后再看排序]`，命中时会看到类似：
   `[B站稍后再看排序] 时长↓ (duration:R)，已合并 5 个后续分页共 298 条并整体重排`
   （若后台翻页失败，会看到 `全量拉取失败（…），仅排序当前页 N 条`）
3. 未改选「默认」等顺序未变化的场景，脚本原样放行，不产生日志。
4. 我的页入口验证：打开 B 站 App「我的」页（iPhone 与 iPad 均可），在「更多服务」第一行应看到固定的 `稍后再看设置`；点击应打开本地设置页，当前排序项高亮，点选其它排序后返回我的页刷新；进入稍后再看列表即按新排序显示。移除记录页里点击「加回稍后再看」可把条目加回稍后再看，点击每行的「删除」可单独删除该条记录（不影响稍后再看），点击条目标题或「看视频」可跳转到对应视频。
5. 增强功能日志：自动移除成功时会出现 `自动移除已看：<标题>`；缺少登录态时会出现 `自动移除：缺少登录态，仅从本次列表隐藏 N 条（未从服务器移除）`；设置页操作的结果都会以 JSON 形式回显在页面提示中；在 App 稍后再看里手动删除 / 清空后，日志会出现 `已记录手动移除 N 条（来自 App 原生删除请求）`，并可在设置页「移除记录」里看到对应条目（`aid` 不在缓存列表时记录为 `视频 <aid>`）。

## 限制与注意

- 只重排手机端当前拿到的列表：不改变服务器顺序，也不影响其它设备；`serial`（默认）的「添加顺序」就是接口返回顺序。
- App 分页接口 `/toview/v2/list`（每页约 50 条）：选非「默认」排序时，首次请求会额外发起若干次后台翻页请求（实测 298 条约需 5 次补充请求，受插件 `timeout=20` 秒限制），合并去重（按 `bvid`/`aid`）后整体排序；返回后 `has_more=false`、`next_key` 为空。条目超过安全上限（20 页 / 2000 条）或任一分页失败会回退为只排当前页，宁可不全也不丢条目。
- 网页分页接口 `/toview/web`（每页通常 20 条）未做后台拉全量，仍只排当前页。
- 「默认」（`serial`）直接放行，不触发后台翻页；「默认↓」「时长…」等所有其他排序都会拉全量。
- 网页接口的条目可能没有 `pubdate`，选「发布/发布↓」时会全部按 0 处理导致看似无效，此时请改用旧接口或其它排序键。
- 油猴脚本里的「固定（fixed）」依赖网页 DOM 与持久化存储，Loon 层只改接口 JSON、不改界面，因此未迁移；本插件只保留排序功能。
- 如果刷新列表后日志里始终没有命中记录，请依次确认：插件已启用、MITM 已开启且根证书已信任、该 B 站客户端确实请求了上述接口（非列表接口或其它私有接口不会命中）。
- 越狱/巨魔等非标准环境未测试；已在真机 iOS Loon 3.5.5 (1037) + B站 App（iPhone）实测：抓包确认 `api.bilibili.com/x/v2/history/toview/v2/list` 的响应被改写，`responseBodyModified=true`，选择「时长↓」后返回列表中 50 条视频的 `duration` 严格降序（30418, 5405, 3383, 3284, …）。
- 我的页入口依赖插件在请求阶段自己拉取原始 `account/mine` / `mine/ipad` 数据并返回本地响应：如果同一请求被其它插件的 request script 先截获、去广告插件更新了 mine 清理逻辑、或 B 站 App 改变「我的」页接口结构，入口可能需要同步调整；如果原始响应拉取失败会回退为原页面（无入口）。实测 Loon 3.5.5 (1037) + 已启用的「哔哩哔哩去广告」插件下，iPhone 入口正常显示在「更多服务」首位并可打开设置页；iPad 端保留 `ipad_*` 原结构并在 `ipad_more_sections` 首位注入入口。
- 自动移除/清除/加回稍后再看/批量添加等会修改 B 站服务器数据的操作依赖从 App 请求头里收集到的登录态（Cookie 中的 `bili_jct` 作为 csrf）；先回 App 打开一次「我的」或「稍后再看」页面即可完成收集。设置页的本地 API 与请求处理使用 Loon 新版 `request` 脚本语法（含 `requires_body=true` 读取 POST body），旧版 legacy 插件不支持这些增强功能，只保留排序。
- 自动移除与原油猴脚本不同：油猴脚本在「打开稍后再看视频」时移除；Loon 只改写列表响应，因此这里改为「每次加载稍后再看列表时」过滤已看完条目并调用删除接口（需在设置页打开开关）。删除接口失败时条目仍会在本次列表隐藏，并在日志中记录失败原因；部分条目若缺少 `aid` 会改用 `bvid` 调用。
- 列表加载/批量删除/翻页共用插件的 `timeout=20` 秒；列表很长（接近 20 页 / 2000 条上限）或网络很慢时，可能在超时前无法完成全量拉取或逐条删除，脚本会尽可能返回已处理的结果。

## 本地测试

任意 Node.js（18+ 即可）在项目目录运行：

```bash
node tests/sort.test.js
```

覆盖：显示名/内部键归一、`$argument` 各种格式解析、URL 匹配、12 种排序结果、缺失字段容错、错误码/非 JSON/未知排序名安全放行、用 `vm` 模拟 Loon 运行时验证改写 body 与单次 `$done` 调用、网页 `/toview/web` 与 App `/toview/v2/list` 分页接口重排并保留分页字段、查询串解析与翻页 URL 构造、首次请求自动拉齐所有分页合并去重后整体排序、翻页失败回退当前页、后续分页/默认排序/非 App 接口不触发翻页、新旧插件文件 URL 正则覆盖 App 接口、候选排序名识别、我的页 `sections_v2` 注入与去广告清理复刻、我的页 response 变体注入、持久化排序优先级、设置页本地 HTML 与写入/重置、我的页 request script 拉取原始响应并本地返回（含失败/非 JSON/报错/无客户端时原样放行）、iPad `/mine/ipad` 保留 `ipad_*` 原结构只在 `ipad_more_sections` 首位注入入口、iPad request script 本地响应注入、iPad 标签栏 `tab/v2` 识别与 iPad UA 判定、iPad 请求拉取原始标签栏并本地原样响应、非 iPad/拉取失败/非 JSON/code≠0 时放行、iPad 标签栏 request 规则与脚本 URL 版本号、登录态收集与解析、自动移除已看（含缺登录态只隐藏）、设置 API 的 state/自动移除/模板/历史/移除已看完/清空/手动移除/恢复/单条删除移除记录/导出回退缓存/收藏夹分页/批量添加/缺登录态报错、设置页正则覆盖本地 API 且带 `requires_body`、我的页 request 规则覆盖 iPhone 与 iPad 路径、设置页内嵌脚本语法检查（含固定入口名、移除记录「加回稍后再看」「删除」按钮与视频跳转链接）、App 原生手动删除 `v2/dels` 请求写入移除记录（`resources` / `aid` 参数、缓存补齐标题、清理缓存、放行原请求）、缓存无 aid 时的最小条目、旧版 `del` 的 `viewed=true` 只记录已看完、`clear` 接口记录手动清空并清空缓存、原生删除/清空 request 规则与脚本 URL 版本号。共 46 项，全部通过。

## 参考

- 原油猴脚本：<https://gitee.com/liangjiancang/userscript/tree/master/script/BilibiliWatchlaterPlus>（LGPL-3.0）
- Loon 插件文档：<https://nsloon.app/docs/Plugin/>
- Loon Script 文档：<https://nsloon.app/docs/Script/>

## 许可

本项目沿用原脚本的 LGPL-3.0 许可；原脚本及说明见 `source/` 目录（来源：<https://gitee.com/liangjiancang/userscript/tree/master/script/BilibiliWatchlaterPlus>）。
