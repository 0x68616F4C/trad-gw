# 怎么一层一层做起来

自底向上，每一层只认识它下面的层。下面的层做完、验过，才做上面的。

```
8  gw 程序      开始页 · 图块 · 桌面端 · 打包
7  给 AI 用的    MCP · 九个工具 · 说明和写法
6  界面的接法    假界面 · Rex            画图  菜单 + 数据 → 一张图（不认识内核）
5  门           本机 socket · 块 · 指和标 · 内核的启动和退出
4  模块         清单 · 检查 · 版本 · 许可 · 批准
3  供需         谁在用 → 开、补、放、停
2  记录 · 沙箱 · 连接        三样互不认识
1  种类         一条数据长什么样、合不合规矩
0  类型         src/base/types.ts
```

## 从道理推出来的几条

1. **外面的事实只发生一次，记下来就不改。** 所以存盘只加不改；错了就追加一条更新的，读的时候看最新的。
2. **不知道和没发生是两回事。** 所以除了数据，还要记“哪一段真的收过”。没收过的一律说没收过。
3. **知道的时间比发生的时间重要。** 每条数据三个时间：`at` 它说的是什么时候，`known` 外面最早什么时候能知道，`got` 我们什么时候收到的。前两个由模块给，第三个由内核盖。
4. **写代码的是 AI，会写错。** 所以模块在沙箱里，手里没有连接、没有钥匙、没有别人的数据，给出来的每一条都要过规矩。
5. **没人用就不该花力气。** 数据没人看就停，模块没人用就退，内核没客人也没有“一直收”就自己退。
6. **谁拿着状态谁负责。** 连接的状态在连接层，供需的状态在供需层。上层只问，不自己记一份。

## 花多少内存、多少力气

用户要求整体够快、够省。下面是线，超过就算没做完。量的时候用 `footprint`（不是 RSS），打包后的程序，写进报告。

| 什么 | 线 |
| --- | --- |
| 内核，没人用时 | 60 MB 以内，CPU 约等于 0 |
| 内核，20 份数据同时在收 | 120 MB 以内，正常行情速度下一个核的 3% 以内 |
| 一个模块进程 | 平时 15 MB 以内，忙的时候短峰 25 MB 以内。没人用 30 秒后就没有这个进程 |
| 一块图 | 60 MB 以内；在动时一个核的 3% 以内（盘口没全达到：平时约 2%，2026-12-28 晚上行情忙时连续半小时 4% 到 5%。刷新放宽到 0.4 秒能降到 2.8%，为了跟手没这么做，见选择 36）；画面没变就不画；不在窗口里一帧都不画 |
| `gw mcp` | 30 MB 以内，100 毫秒内答得了第一句 |
| `gw desk` | 25 MB 以内，没事时 CPU 是 0 |
| 打开一块看过的图 | 300 毫秒内看到旧数据，再接上新的 |
| 收到一条到画出来 | 盘口和成交表 99% 在 350 毫秒以内，K 线等其他图 99% 在 200 毫秒以内 |
| 盘口和成交表刷新 | 每 200 毫秒最多画一次，期间只保留最新的待画状态，推送停止后也要画出最后一份 |
| 连开 10 分钟 | 内存不涨 |

办法：不轮询，等事件；不复制大数组，内核里只留“现在”的那一点，过去的都在盘上，要才读；一次只读看得见的那一段；进程能不起就不起；大的东西边读边送。

## 文件夹

```
src/base/     类型、一份数据的名字、周期
src/kinds/    每个种类一份 JSON 描述，和照着它检查的代码
src/store/    SQLite
src/box/      沙箱，和沙箱里的那一头
src/net/      替模块上网：请求、长连接
src/kernel/   供需、模块、块、指和标、门。不许出现交易所的名字和 Rex
src/menu/     菜单：一块能写什么、写得对不对、怎么讲给 AI 听
src/draw/     画图。只用标准画布接口，不许出现 Bun、Node、内核、Rex
src/agent/    MCP、工具、提示词
src/term/     把终端当成一块屏幕：放图片、写字、收鼠标和键盘。不认识内核，不许出现 Rex
src/touchid/  弹系统的指纹窗口
src/desk/     fake  rex。整个仓库只有 src/desk/rex 能认识 Rex
src/app/      gw 的几种身份
test/fake/    假交易所、录好的行情
```

跨文件夹只能引用别人的 `index.ts`（`src/base/types.ts` 除外）。

---

## 第 1 层　种类，`src/base` `src/kinds`

```ts
// src/base/index.ts
feedKey(feed: Feed): string            // 规范写法：键排序，嵌套的 from 也排。同一份数据永远同一个字符串
feedOf(key: string): Feed
spanMs(period: string): number | null  // "1m" "1h" "4h" "1d" "1w" …；月不收，长短不一
cleanParams(spec: Record<string, ParamSpec>, given: Params): Params   // 补默认值，多的、错的抛错并写明能填什么

// src/kinds/index.ts
kind(name: string): Kind | null
kinds(): Kind[]
identity(kind: Kind, item: Item): string           // 同一份数据里，靠它认出是不是同一条
spanOf(kind: Kind, params: Params): number | null  // 一条管多长时间
checkItem(kind: Kind, params: Params, item: unknown): string | null   // null 是合规矩；不然说清哪里不对
```

- 种类是**数据，不是代码**：`src/kinds/candle@1.json` 这样一份描述，写明字段、哪些字段必须有、大小关系、靠什么认、一条管多久、怎么留（都留 / 只留现在 / 留最近几条）、多久没来算过期。
- 八个种类都写：`candle@1` `price@1` `book@1` `trade@1` `funding@1` `value@1` `flow@1` `liquidation@1`。内容见 arch.md 第 5 节。
- `candle@1`：`open high low close` 必有，`volume`（几个币）必有，`turnover`（成交了多少计价的钱）可以没有。
- `book@1`：`ask` `bid` 各最多 50 档 `[价, 量]`，卖从低到高，买从高到低，买一必须低于卖一。
- 数一律是有限的 JS 数字。`null`、`NaN`、字符串都不合规矩。
- `at` 要对齐：一条管 1 小时的，`at` 必须是整小时（周和日按 UTC）。`known` 不能早于 `at`；走完的 K 线 `known` 必须 ≥ `at` + 周期。

## 第 2 层之一　记录，`src/store`

一个 SQLite 文件，WAL。**只有这一层知道有数据库。**

```ts
openStore(file: string, now?: () => number): Store
```

| 要做到 | 说明 |
| --- | --- |
| 加数据 `add(feed, by, items)` | `by` 是哪一版代码。只收走完的。和已有最新一条完全一样的不再写；不一样的追加一行。一次一个事务 |
| 读数据 `read(feed, span, { knownBy?, last?, by? })` | 每个身份只给最新的：先看版本新旧，再看写入先后。收起来的版本不看。`by` 指定核对哪一版。`knownBy`：只给那时已经知道的。按 `at`、`id` 排好 |
| 收过哪些 `cover(feed, by, span)` `covers(feed)` `gaps(feed, span)` | 相邻的合并。收起来的版本不算，读时连同内存中未落盘的尾段一起算 |
| 连续收听 `listen(feed, by, from, margin)` | `heard(at)` 延长当前段，首个安全区间和以后约每分钟落盘一次。`stop()` 收尾，`discard()` 撤回本次收听推断并保留历史确认的部分 |
| 版本 | 存每一版的清单、代码、谁写的、检查结果；哪一版在用；把某一版收起来（退回时用） |
| 许可 | 哪个模块、哪个域名、什么时候批的；能收回 |
| 一直收、块、选区、标记、想法、事件 | 照 arch.md 第 6 节的表 |

- 排法：`fact` 不要另外的索引，主键就是存放顺序（`WITHOUT ROWID`）。值存成数组，不带字段名；字段名按顺序记在 `feed` 那一行里，所以这一层不用认识种类，文件自己说得清自己。
- 特征：进程随时被 `kill -9`，重开后不坏，最多丢最后一批。
- 100 万条 K 线，读其中一段 3,000 条在 20 毫秒以内。
- 事件写明谁、什么时候、做了什么。批准、拒绝、提交、启用、停用、退回永久留。机器报错、坏行汇总、核对结果留 90 天，启动时和之后每天分批清理。

## 第 2 层之二　沙箱，`src/box`

```ts
openBox(o: {
  exec: string[];                    // 执行什么
  reads: string[];                   // 除了系统库，还能读哪几个文件
  http?: (r: HttpAsk) => Promise<HttpReply>;   // 模块要上网时，替它去。没给就是不能上网
  log?: (text: string) => void;
  memory?: number;                   // 默认 300 MB
  onRead?(batch: { line; epoch; texts; now }, groups: unknown[]): void; // 检查时按原文顺序看每条消息的解码结果
}): Promise<Box>

type Box = {
  load(code: string): Promise<void>;
  history(a: { output; params; from; to; now }): Promise<unknown>;
  live(a: { output; params }): Promise<unknown>;
  read(a: { line: string; epoch: number; texts: string[]; now }): Promise<unknown[]>;   // 每条消息一组
  calc(a: { output; inputs; params; now }): Promise<unknown>;
  forget(line: string): void;        // 这条连接没人用了，清掉它的 mem
  close(): Promise<void>;
  readonly gone: Promise<string>;    // 死了，和死因：自己退的、超时、内存超了、被关的
};
```

- 沙箱规则默认全禁，照 arch.md 第 13 节。25 种越界办法全部搬成测试。macOS 的 sysctl 只放行 `hw.` 开头的硬件参数（Bun 启动要用，换系统版本后要的可能不止一个），进程表连长度也查不到。
- 一行一条 JSON，走标准输入输出。模块自己 `console.log` 不能弄乱协议。
- 沙箱里的那一头 `src/box/host.ts` 是**一个文件，不引用别的**，这样 `reads` 只要放行它。代码用 `AsyncFunction` 执行，不当文件加载。
- history 里的 gw.text 和 gw.json 共用 HTTP 请求和限制，前者返回原文，后者解析 JSON。
- 时间由内核给（`now`），随机数不给：同样的输入必须得到同样的结果。算出 `NaN` 要报错，不能变成 `null`。
- `mem`：每条连接一份，`epoch` 变了就清空。
- 每次调用有时限，到了就杀掉整个进程，不留半死的：模块自己连着算最多 5 秒，等网关替它上网的时间不算；一次 `history` 从头到尾最多 5 分钟。
- 内存：有活在干的时候 50 毫秒看一次，闲着 1 秒一次。不许靠反复起 `ps`，用 `bun:ffi` 调系统接口。

## 第 2 层之三　连接，`src/net`

```ts
type Gate = { module: string; goes: { http: string[]; socket: string[] }; allowed: ReadonlySet<string> };  // allowed：用户批准过的域名
openNet(o?: { dial?: (host: string) => string | null; now?: () => number }): Net   // dial 只给测试用：把域名指到本机的假交易所

net.http(gate, ask: { url; method?: "GET" | "POST"; headers?; body? }): Promise<{ status; body }>
net.join(gate, say: { url; join?; leave?; ping? }, on: { text(line, epoch, text); pong?(line, epoch); up(line, epoch); down(line, why, retryAt) }): Joined
joined.again()     // 退订再订，盘口接不上时用
joined.leave()
net.close()
```

- 每次请求、每条长连接都核对三样：是不是 `https` / `wss` 和 443；清单写了没有；用户批准了没有。带用户名密码的网址、IP 地址、`localhost` 一律不去。**不跟着跳转**，3xx 当成出错并写明想跳去哪。
- 同一个网站最多 4 个请求同时在飞，起步之间至少隔 120 毫秒。对方说太快了（429、418）就整站一起按它给的时间等，最多重试 3 次。一次最多 20 秒、10 MB。
- 同一个模块、同一个地址只开一条长连接，几份数据共用，各订各的。没人用了 5 秒后关。
- `on.text` 一条连接只叫一次，不是每个订阅叫一次。
- 断了：1、2、4 … 最长 30 秒重试，重连后 `epoch` 加一，重新订阅。20 秒没消息就发心跳，文字与原生 pong 都刷新存活时间，45 秒没有任何消息就当成断了。电脑睡醒也要很快发现（看时钟跳了没有）。
- 一条消息最大 4 MB。只收文字。

## 画图，`src/draw`

纯函数，不认识内核，也不认识 Rex。以后网页也用它。

```ts
draw(ctx: CanvasRenderingContext2D 的一个子集, scene: Scene): Layout
type Scene = {
  w: number; h: number; ratio: number;          // 像素；ratio 是一个逻辑点几个像素
  theme: Theme; title: string;
  panes: { layers: { as: "candles"|"volume"|"line"|"bars"|"band"|"dots"; name: string; unit: string; items: Item[]; covers: Span[] }[] }[];
  view: { from: number; to: number };           // 看哪一段
  cursor?: { x: number; y: number }; pick?: Span;
  marks: { at: number; text: string }[];
  state: { tone: "live" | "filling" | "stale" | "off"; text: string };
};
type Layout = { timeAt(x): number; xOf(t): number; paneAt(y): number | null; plot: Rect };
```

- 层是一张登记表，每层一个文件，写明能接哪个种类、怎么算上下界、怎么画、光标停住时读出什么。加一种画法只多一个文件。
- 同一格里单位不一样的层，不画，抛错写明先换算或分成两格。
- 没收过的那段画成斜线的空，不连线。
- 先做 `candles` 和 `volume`，其余四种也做，都要有快照测试。
- 图要好看：对齐 OKX、TradingView 那种水准。坐标刻度取整、价格标签不重叠、最新价有一条虚线和标签、两根线之间清楚、中文清楚、明暗两套。
- 时间按这台电脑的时区显示。默认绿涨红跌，在主题里改一处。

---

## 第 3 层　供需，`src/kernel/source.ts` `src/kernel/hub.ts`

分两半。**一头只管问外面**（source），不知道谁在用、不存东西；**另一头只管谁在用**（hub），不知道沙箱和连接。

```ts
// source：某个模块的某一版，跑起来的样子 = 沙箱 + 连接 + 规矩
openSource(o: { version: { module; n; manifest; code }; allowed: ReadonlySet<string>; net: Net; now }): Source
source.past(feed, span): Promise<{ items: Item[]; bad: string[] }>     // 每条都过了规矩，不合的进 bad
source.follow(feed, on: { items(items: Item[]); heard?(at: number); poll?(span: Span); up(); down(why, retryAt); bad(why) }): { stop() }
source.calc(feed, inputs: Record<string, Item[]>): Promise<Item[]>
source.close();  source.gone: Promise<string>
```

- 沙箱要用时才起。没有人 follow、也没有请求在跑，30 秒后退。
- 一条连接上的消息只 `read` 一次，结果按 `output` 加 `params` 分给各自的人。没人要的扔掉。
- 实时来的一条没写 `known`：走完的填 `at + 周期`，没走完的填收到的时间。
- `lost` 就退订再订，同时当成断过一次。
- `live: { every }` 的，无周期时每次回看 max(2 × every, staleMs) 毫秒，有周期时回看 every 加两个周期，保证覆盖上一根的起点。

```ts
openHub(o: { store; source(module): Source | null; now; error?(name, why) }): Hub
hub.use(who: string, feed, from: number, on: { past(items, covers); now(items); state(s) }): { more(from); drop() }
hub.query(who, feed, span): Promise<{ items; covers: Span[]; state: State; asOf: number | null }>
hub.always(feed, on: boolean)
hub.changed(module)              // 换了版本或停了
hub.list(): { feed; key; who: string[]; state: State; always: boolean }[]
type State = { is: "off" | "filling" | "live" | "down" | "error"; last: number | null; why?: string; retryAt?: number; since?: number | null; covers?: Span[] }
```

一份数据从开到停：

```
有人要 → 接上实时，先扣住 → 看缺哪几段，一段段补 → 合起来放行 → live
断了   → down，还给看旧的，写明停在几点 → 重连 → 从断的那一刻补起 → live
没人用 → 等 30 秒 → 停 → off
```

- 走完的才存盘，没走完的最新一条只放内存，新来的人也能拿到它。
- **收过的范围只在真的收过时才写**：有周期的数据按走完的格子记，缺格按历史复查结果记。无周期历史按成功问到的区间记，定时取数也一样。
- 无周期长连接接通并补完历史后，从接通起算。同一连接上任何消息或 pong 的收包时间都是在听的证明。断开或落盘只算到最后一次证明前 1 秒，不能用发现断开的时间。重连另起一段。
- `past: false` 的（如盘口）补不回来，断的那段就留空。
- `past: "recent"` 接通和重连后各成功取一次 [max(需求起点, 上次收到的 at), 现在)，可重试错误按原起点退避重试，从返回最早的 at（不早于 from）记到 to，空批不记。左翻和查早段只读已有数据。
- 只留现在的种类（`price@1` `book@1`）只在标了一直收时存盘。盘口每秒最多存一张，覆盖按连续收听记。
- 无周期、可补历史、逐条留的数据，在接通 10 分钟后及之后每小时取最近 10 分钟的历史核对。只在共同区间比较本版身份，两头各留 1 秒，`recent` 从实际返回的最早一条算。历史多的补入，实时多的不报错，请求失败等下次。漏报写进模块错误，`find`、`draft` 都能看到。同一模块同版同一产出的所有品种从此只认历史确认，换版独立判断。
- 同一份数据，每个人每秒最多收 10 次；按身份合并，成交不能丢，攒一批给。
- `query`：没在收的，先取新的再答；在收的，直接答。都写明最新一条是几点的。
- 换版本：新版先接上，收到东西了才停旧版。30 秒还没收到，就留在旧版并报错。

计算产出有自己的周期时用自己的，否则沿输入名升序的第一项逐层找。供需、图块和标记都通过 `src/base` 的 `firstInput` 选输入，不依赖清单和请求的键顺序。周线从 UTC 周一开始。

**算出来的数据不存盘。** 用同样的代码和同样的输入，随时能再算一遍。`calc` 的 `output` 是本次要算的产出名，每次只返回这一样。用到时现算：要哪一段，就往前多取 `before` 条喂进去。输入来了新的，最多每 250 毫秒重算一次最后那几条。`known` 由内核填：用到的输入里最晚的那个。上面断了，下面也写断了，说明在等谁。绕圈的、种类对不上的，接线时就拒绝。

## 第 4 层　模块，`src/kernel/modules.ts` `src/kernel/check.ts` `src/kernel/permit.ts`

```ts
openModules(o: { store; net; approve: Approver; now }): Modules
modules.propose(who, { name; title; hosts: string[]; why }): Promise<{ ok: boolean; say: string }>
modules.submit(who, { name; manifest; code }): Promise<Report>          // 过了就上线
modules.draft(name): 最近一版的代码、清单、检查结果、最近的错误
modules.list(); modules.rollback(who, name, n); modules.stop(who, name); modules.start(who, name)
type Approver = (ask: { module; title; hosts; why }) => Promise<"yes" | "no" | "cannot">
type Report = { n: number; ok: boolean; live: boolean; checks: { what: string; ok: boolean | null; say: string }[] }   // ok 是 null：没查到，写明为什么
```

清单顶层的 `symbols` 按书写顺序匹配，唯一的 `*` 代表非空币名，值是计价。例如 `{"*-USDT-SWAP":"USDT","*-USDT":"USDT","*-USDC":"USDC","*-BTC":"BTC"}`、`{"*USDT":"USDT"}` 或 `{"*":"USDC"}`。取数产出有 symbol 且涉及价格、数量或单位“币”时必填。检查试用品种和全部固定选项，开图和查询也要匹配。

- 产出可写 `title`，默认用模块标题。图例按清单顺序追加除 symbol、period 以外的参数，费率附实际结算间隔。
- K 线和价格默认用计价，K 线 volume 为币数，turnover 为计价金额。其他取数产出写 `unit`，如“币”（换成币名）、“张”、“小数 / 次”。盘口、成交、爆仓的价格仍用计价，数量用 unit。没有 symbol 时请明确单位。字段用途见种类的 measures。
- 计算产出默认继承输入单位，不同单位的输入须明确写结果 unit，如“% / 年”。换版按原品种实际单位核对，可新增品种。
- 清单里每样产出多写一项 `try`：拿什么设置去试，比如 `{ "symbol": "BTC-USDT", "period": "1h" }`。

清单和装载先后检查，通过后最多同时查 4 样产出。每样内部按下表顺序查，失败只停这一样，其他照查。报告按清单顺序列出，全部通过才能上线。

| 检查 | 怎么查 | 没过时怎么说（写给 AI 看） |
| --- | --- | --- |
| 清单 | 名字只能小写字母、数字和 `-`；取数据的和算的不能兼得；种类都认识；要去的地方都批准了 | 哪一项、现在是什么、该是什么 |
| 装得上 | 放进沙箱执行一次，该有的函数都有 | 带行号 |
| 给得全 | 有周期要 600 条，无周期回看 max(600000, staleMs) 毫秒。少了就是没翻页或者翻早了 | “要了 600 根，只给了 100 根，像是没翻页” |
| 合规矩 | 每条都过种类的规矩；没走完的不能冒充走完的；超出所问时间的不要 | 第几条、哪个字段、是什么值 |
| 新不新 | 最新一条没有过期 | 最新一条是几点的，现在几点 |
| 稳不稳 | 同一段取两次，走完的都一样。`recent` 的窗口会移动，只取一次，稳定性记没查到 | 哪一条、两次各是多少 |
| 实时通不通 | 接上，最多等 30 秒，收到 3 批就够。轮询间隔 ≥ 15 秒只等 1 批，种类标了 `rare: true` 表示长期无记录也正常，空历史的新鲜度和只有确认无报错的实时检查记没查到。共用连接时按 read 返回的产出名区分原文。录下来读两遍，结果一样；`at` 对得上现在这一根 | 收到的原文前 300 个字，和读出来的东西 |
| 前后对不对得上 | 实时给的走完的那根，和补来的一样。30 秒里没有走完的，写没查到；上线后头一次走完时再查一次 | 两边各是多少 |

- 每一版都留着，不管过没过。上线的只有一版。退回 = 把后面的收起来，用那一版。上线和退回都要和所有上线过的取数版本核对，同名产出的种类和单位不能变，删掉再加回来也一样。
- 5 分钟里崩 3 次，停掉这个模块并写明原因。
- 一次只弹一个批准窗口，其余排队。批准的域名写进许可表和事件表。明确拒绝只写事件，不授予许可。无法弹窗不记为拒绝。

## 第 5 层　门，`src/door` `src/kernel/`

`src/door` 是两头共用的：消息的类型、客人那一头的连接。内核那一头在 `src/kernel/door.ts`。一行一条 JSON，本机 socket 文件，权限 600，放在 `GW_HOME`（默认 `~/.gateway`）里。

- 客人先说 `hello { as: "block" | "agent" | "desk" | "start"; build; where?; block?; read? }`，内核答 `welcome { build }`。
- 其余是一问一答 `{ id, do, … } → { id, ok } | { id, err }`，加上内核主动推的（`seen` `menu` `past` `now` `state` `marks` `open` `close` `front`），见 arch.md 第 7 节。
- 什么身份能做什么，写成一张表。`agent` 带 `read` 的只能看。没有任何身份能批准、退回，除了 `start`（用户自己在“开始”页里点）；批准一律走 Approver。
- 无周期订阅的 `state` 推送带 `covers` 快照，替换图块订阅范围内的旧覆盖。仅在 `live` 时，图块从 `since` 延到视窗右边，省略时延长末段，`null` 表示已发现抽样、不可延长。显示延长不写进查询或磁盘。
- 块：`src/kernel/blocks.ts`。菜单先验再存：层和种类对得上、同一格单位一样、没有多余的字段。改一次存一版。每块的 `idea` 只留最近 20 版菜单，按 U 用本块的 `undo` 把上一版重新检查、存版并推送，其他窗口短暂提示“图已改，按 U 退回”。
- 块不在窗口里（接法说的）就不给它数据、也不算有人在用，最后一人离开后仍等 30 秒再停。还在但看不见时照常收，暂停画图和终端输出。
- 指和标：`src/kernel/notes.ts`。标记里的字写了数字就退回；`{open} {high} {low} {close} {value} {change}` 由内核在标记时按原周期填好，连同原话和位置一起存。数值以后不变，缺值保留“—”。跨周期显示时注明原周期，位置对齐到目标周期的起点。

内核的一生，`src/kernel/main.ts`：

- 同一个 `GW_HOME` 只能有一个内核。用一个独占的 SQLite 锁文件，进程死了锁自动没。
- 除 desk 外，客人连不上就自己把内核拉起来（脱离终端），最多等 3 秒。几个客人同时拉，只有一个成。
- 打包版 `build` 以 13 位打包时间（毫秒）开头，连字符后是 UUID，按字符串升序比较。新客人比内核新才要求替换，旧客人直接接入新版。交接时在内核锁里给新版留一秒启动时间，超时后允许旧版重新启动。
- 开发版没有可比较的时间，首次连接时版本不同仍换内核。已连过的客人重连时跟随内核。desk 必须同版，不参与升级。
- `runKernel(build, ready)` 只在赢得锁、门开始监听后调用一次 `ready()`。应用层在这个回调里起一个 `gw desk`，内核运行期间接法意外退出就补起，内核退出时一起停。
- desk 不算客人，不启动或替换内核。连不上就退出，连上后等 `client.gone` 再退出。下次 gw 或 gw mcp 启动内核时，由新内核所在进程重新启动 desk。
- 没有客人、没有一直收，10 分钟后自己退。收到 SIGTERM，1 秒内收尾。
- 日志一个文件，最多 5 MB，满了留一份旧的。

---

## 第 6 层　界面，`src/term` `src/desk` `src/touchid`

```ts
// src/term：把终端当成一块屏幕
openTerm(o?: { input?; output?; env? }): Promise<Term>
type Term = {
  pause(on: boolean): void;   // 暂停输出时取消在途图片，恢复后首帧整张发送
  size(): { cols; rows; w; h; cell: { w; h } };      // w、h 是真的像素
  look(): { dark: boolean; bg: string; fg: string };
  on(what: "resize" | "look" | "key" | "mouse" | "paste" | "close", f): () => void;
  picture(rgba: Uint8Array, w: number, h: number, at?: { col; row; cols; rows }): Promise<void>;   // 换图不闪
  text(row: number, runs: { s: string; fg?; bg?; bold?; dim?; under? }[]): void;                    // 中文算两格宽
  title(s: string): void;  status(s: "working" | "blocked" | "idle", msg?: string): void;           // OSC 7501
  resume(argv: string[]): void;                                                                    // OSC 7577
  close(): void;
};
mouse: { kind: "down" | "move" | "up" | "wheel"; x; y; button; dx?; dy?; shift; alt }                // x、y 是像素
```

- 图片走 Kitty 图片协议。鼠标用像素坐标（1016），不支持就按格子算。
- 退出、崩了、被 Ctrl-C，都要把终端恢复原样。

```ts
// src/desk：界面的接法。内核说开一块、关一块，它去做；哪块还在窗口里，它来说
type Desk = {
  name: string;
  env: string[];  // 让 AI 会话转交给 gw mcp 的位置变量名
  recovery?: { title: string; details: string; state(): boolean; set(on: boolean): void };
  open(o: { env?: Record<string,string>; argv: string[]; label: string; beside?: string; side?: "right" | "below" }): Promise<string>;   // 回它在哪（where）
  close(where: string): Promise<void>;
  front(where: string): Promise<void>;
  watch(f: (where: string, here: boolean, visible: boolean) => void, baseline?: () => Promise<Map<string, boolean>>): () => void;
  badge(where: string, s: "blocked" | "none", msg?: string): Promise<void>;
  here(env: Record<string, string | undefined>): string | null;     // 我在哪一格
};
```

接法启动和事件流重连时先用 `find` 取块的位置和 `here`。首份快照只报已知位置的差异，假定在的块都看得见，因此一直在后台的也要重报。此后只报变化，疑似消失再取一次快照确认。快照失败、事件流或接法断开时保留在不在，恢复可见。

Rex 的 `session.view` 里，所有窗口的块都在，只有 `active_window_id` 指向的窗口看得见。找不到当前窗口时按全部看得见处理。假界面用 `place(id, here, visible = here)` 模拟。

打包版在 Rex 内通过 OSC 7577 报告恢复命令。开始页是 `[gw 绝对路径]`，图块是 `[gw 绝对路径, "block", 编号]`。只有用户设置过 `GW_HOME` 时，接法才通过 `rex split/run --env=GW_HOME=绝对路径` 把目录随终端保存，不套 env 程序。

有图且未启用恢复时，在已有行情页提示按 S。没有 `recovery` 能力的界面不显示提示和开关。设置页先展示配置路径和两条规则，用户选择开启后才写。配置取 `REX_CONFIG`，否则取 `$XDG_CONFIG_HOME/rex/init.lua` 或 `~/.config/rex/init.lua`。只信任指定绝对路径的开始页（`resume.trust.gw`）及 `block` 加一个 ID（`resume.trust.gw-block`），gw 入口只接受正整数编号。按 [Rex 恢复规则](https://www.superlogical.com/rex/docs/customize/resume-rules.md) 用 `rex config check` 校验、`rex config reload` 生效。关闭只移除原样片段；原来没有文件且没有其他内容时删掉新文件。遇到符号链接、只读文件、规则冲突或片段被改，保留原文并提示核对。

一份接法管整台 Rex，不是管一个会话：用户在哪个会话里开的图都算。`open` 开在 `beside` 所在的那个会话。

```ts
// src/touchid
touchId: Approver      // 弹 Mac 的指纹窗口，没指纹时可以用 Mac 密码。窗口上的字由内核给
```

---

## 菜单，`src/menu`

```ts
type Menu =
  | { block: "chart"; title: string; panes: { layers: { as: string; feed: Feed }[] }[] }
  | { block: "book"; title: string; feed: Feed }
  | { block: "table"; title: string; feed: Feed };
checkMenu(menu: unknown, look: (feed: Feed) => { kind: string; unit: string } | string): Menu   // 不对就抛错，写明能填什么。look 回字符串就是“为什么没有这份数据”
menuGuide(): string            // 讲给 AI 听的说明，从 src/draw 的层登记表自动生成，不手写
```

## 门里能做的事

| `do` | 谁能 | 做什么 |
| --- | --- | --- |
| `find` | 都能 | 模块和它们给什么、每份数据的状态、有哪些块、哪块在 `where` 旁边、最近的选区 |
| `query` | 都能 | 一份数据的一段，直接给条目和收过的范围。怎么写成话，是 agent 那边的事 |
| `draft` | 都能 | 一个模块最近一版的代码、检查、错误 |
| `propose` `write` `show` `mark` `switch` | agent（不带 read）、start | 见第 7 层 |
| `use` `drop` `more` `pick` `undo` | block | 要数据、选一段、切换最近两版菜单 |
| `open` | block、start | 请界面开一格：argv、放在谁旁边。会话就是这样开的，内核不知道那是什么程序 |
| `rollback` `stop` `start` `forget` | start | 退回、停、开、清掉某个会话的标记 |
| `setting` | block、start | 存取几个设置：用哪家 AI、主题 |
| `seen` | desk | `{ where, here, visible }`，内核向块推 `seen { here, visible }`。只存是否在（here），是否看得见（visible）只放内存 |

`find` 的每个模块有 `versions: { n, ok, at, live }[]`，最近 20 版，新版在前。ok 表示检查通过且未收起，live 表示正在用。顶层 `sessions: { session, marks }[]` 只列还有标记的会话，最近标记的在前。AI 的文字摘要不展开这两项。

`find` 按会话位置隔离块标题，但本机客人自报的 `where` 不能用来认证身份。

`show` 摆一块新的：内核存菜单、分编号，请接法开 `gw block <编号>`，放在说话的那个会话旁边。已经有好几块时，接着最后一块往下排，不把会话挤没。

## 第 7 层　给 AI 用的，`src/agent`

```
src/agent/mcp.ts        标准输入输出上的 MCP，答得了 2025-06-18 和 2026-07-28 两代
src/agent/tools.ts      九个工具：名字、说明、收什么、怎么转成门里的一问、怎么写成话
src/agent/words.ts      把数据写成话：价格、时间、单位；最多 8,000 个字
src/agent/prompts/*.md  底线、取数据的写法、算的写法、摆块的写法、挑毛病
src/agent/launch.ts     怎么开一个 Claude Code 或 Codex：找得到吗、登录了吗、命令怎么拼
```

- 工具照 arch.md 第 16、17 节，字句照第 19 节的草稿。`find query guide draft propose write show mark switch`，`--read` 只留 `find query guide draft`。
- 一次调用最多 45 秒，到 40 秒还没好就回“还在查，用 draft 看结果”。
- `query` 带 `save: true`：写成 CSV 放 `GW_HOME/tmp`，回路径、列名、条数、从几点到几点。一天后内核清掉。分页下载只核对开始和结束的模块版号，两页之间换版又换回来检测不到。
- 每次都写明最新一条是几点的；没在收的、旧了的、那段没收过的，写在最前面。
- 会话里自带的工具一个不关；沙箱和问不问，跟着用户自己的设置，不加任何开关。
- 只把网关的工具事先放行：Claude Code 用 `--allowedTools mcp__gateway`，Codex 用 `default_tools_approval_mode="approve"`。

## 第 8 层　`gw`，`src/app`

| 身份 | 做什么 |
| --- | --- |
| `gw` | 开始页。先确认内核在跑 |
| `gw link` | 桌面端用的入口 |
| `gw block N` | 画第 N 块，收鼠标键盘 |
| `gw mcp [--read]` | 给 AI 用 |
| `gw kernel` `gw module` `gw desk` | 自己起的，用户不用管 |

**开始页**：认出 AI → 点选项（交易所、币、周期）→ 下面的话跟着变，能改 → 回车 → 按指纹 → 旁边开出会话 → 这一格显示 AI 写到哪、检查过了几样 → 上线后这一格自己变成图。以后再打开，显示有哪些块和模块，点一下回到那块。

选项来自 `src/app/starters/*.json`：每家交易所一份，写明中文名、去哪几个域名、有哪些币、模块叫什么。

**`gw link`** 用开始页身份连内核。标准输入输出每行一个 JSON，先校验，只转发[约定](desktop.md#和网关怎么说话)里的九种请求。添加行情和本机设置与开始页共用，断线和重连会通知界面。输入关闭就退出，内核和图继续跑。

**桌面端** 在 `desktop/`，用 NSH v0.11.1 和 TSX 写。运行 `bun desktop/build.ts` 先打包网关，再把它放进应用。界面用 `asset:/bin/gw` 启动 `link`，只管配置，图仍在 Rex。实测应用占 107.2 MiB。下面是 macOS 无头测试的数，界面跑在 NSH 开发宿主里，不是打包后的应用：打开到能操作 0.4 秒。空闲时界面占 109 MiB，CPU 0.4% 到 1%；`gw link` 占 32 MiB，CPU 0.3%。

子进程归启动它的那段响应式代码管，那段一重跑，NSH 就把它杀掉。所以 `gw link` 在窗口组件里启动，并且不跟着“是否可见”重跑。

**图块**：后台继续合入数据，不画、不写终端。切回时用当前尺寸、明暗和最新数据在 300 毫秒内完成首帧。滚轮缩放（以鼠标为中心），横滚或按住空格拖是平移，拖一下是选一段，回车拿选中的那段去问，Esc 取消，`0` 回到最新。往左看到没有数据的地方，自动去补更早的。内核断了：停在最后一帧，写明断了，连上再接着画。

**打包**：`bun run build` 出一个文件 `dist/gw`，里面有画图库、指纹小程序、提示词、选项。必须带 `--no-compile-autoload-bunfig --no-compile-autoload-dotenv`。
