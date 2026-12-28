# 怎么一层一层做起来

自底向上，每一层只认识它下面的层。下面的层做完、验过，才做上面的。

```
8  gw 程序      开始页 · 图块 · 打包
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

## 文件夹

```
src/base/     类型、一份数据的名字、周期
src/kinds/    每个种类一份 JSON 描述，和照着它检查的代码
src/store/    SQLite
src/box/      沙箱，和沙箱里的那一头
src/net/      替模块上网：请求、长连接
src/kernel/   供需、模块、块、指和标、门。不许出现交易所的名字和 Rex
src/draw/     画图。只用标准画布接口，不许出现 Bun、Node、内核、Rex
src/agent/    MCP、工具、提示词
src/desk/     fake  rex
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
| 读数据 `read(feed, span, { knownBy?, last? })` | 每个身份只给最新的：先看版本新旧，再看写入先后。收起来的版本不看。`knownBy`：只给那时已经知道的。按 `at`、`id` 排好 |
| 收过哪些 `cover(feed, by, span)` `covers(feed)` `gaps(feed, span)` | 相邻的合并。收起来的版本不算 |
| 版本 | 存每一版的清单、代码、谁写的、检查结果；哪一版在用；把某一版收起来（退回时用） |
| 许可 | 哪个模块、哪个域名、什么时候批的；能收回 |
| 一直收、块、选区、标记、想法、事件 | 照 arch.md 第 6 节的表 |

- 特征：进程随时被 `kill -9`，重开后不坏，最多丢最后一批。
- 100 万条 K 线，读其中一段 3,000 条在 20 毫秒以内。
- 事件表只加不改，每条写明谁、什么时候、做了什么。

## 第 2 层之二　沙箱，`src/box`

```ts
openBox(o: {
  exec: string[];                    // 执行什么
  reads: string[];                   // 除了系统库，还能读哪几个文件
  http?: (r: HttpAsk) => Promise<HttpReply>;   // 模块要上网时，替它去。没给就是不能上网
  log?: (text: string) => void;
  memory?: number;                   // 默认 300 MB
}): Promise<Box>

type Box = {
  load(code: string): Promise<void>;
  history(a: { output; params; from; to; now }): Promise<unknown>;
  live(a: { output; params }): Promise<unknown>;
  read(a: { line: string; epoch: number; texts: string[]; now }): Promise<unknown[]>;   // 每条消息一组
  calc(a: { inputs; params; now }): Promise<unknown>;
  close(): Promise<void>;
  readonly gone: Promise<string>;    // 死了，和死因：自己退的、超时、内存超了、被关的
};
```

- 沙箱规则默认全禁，照 arch.md 第 13 节。试验里跑通的写法在 `/tmp/gw-arch/bun/strict.ts`，25 种越界办法也在那里，全部搬成测试。
- 一行一条 JSON，走标准输入输出。模块自己 `console.log` 不能弄乱协议。
- 沙箱里的那一头 `src/box/host.ts` 是**一个文件，不引用别的**，这样 `reads` 只要放行它。代码用 `AsyncFunction` 执行，不当文件加载。
- 时间由内核给（`now`），随机数不给：同样的输入必须得到同样的结果。算出 `NaN` 要报错，不能变成 `null`。
- `mem`：每条连接一份，`epoch` 变了就清空。
- 每次调用有时限（`history` 60 秒，其他 5 秒），到了就杀掉整个进程，不留半死的。
- 内存：有活在干的时候 50 毫秒看一次，闲着 1 秒一次。不许靠反复起 `ps`，用 `bun:ffi` 调系统接口。
- 试验品里的旧版在 `~/Code/firm-ux-concepts/gateway/kernel/host.js`、`box.ts`，可以参考，别照抄。

## 第 2 层之三　连接，`src/net`

```ts
type Gate = { module: string; goes: { http: string[]; socket: string[] }; allowed: ReadonlySet<string> };  // allowed：用户批准过的域名
openNet(o?: { dial?: (host: string) => string | null; now?: () => number }): Net   // dial 只给测试用：把域名指到本机的假交易所

net.http(gate, ask: { url; method?: "GET" | "POST"; headers?; body? }): Promise<{ status; body }>
net.join(gate, say: { url; join?; leave?; ping? }, on: { text(line, epoch, text); up(line, epoch); down(line, why, retryAt) }): Joined
joined.again()     // 退订再订，盘口接不上时用
joined.leave()
net.close()
```

- 每次请求、每条长连接都核对三样：是不是 `https` / `wss` 和 443；清单写了没有；用户批准了没有。带用户名密码的网址、IP 地址、`localhost` 一律不去。**不跟着跳转**，3xx 当成出错并写明想跳去哪。
- 同一个网站一次一个请求，两次之间至少隔 120 毫秒。对方说太快了（429、418）就按它给的时间等，最多重试 3 次。一次最多 20 秒、10 MB。
- 同一个模块、同一个地址只开一条长连接，几份数据共用，各订各的。没人用了 5 秒后关。
- `on.text` 一条连接只叫一次，不是每个订阅叫一次。
- 断了：1、2、4 … 最长 30 秒重试，重连后 `epoch` 加一，重新订阅。20 秒没消息就发心跳，45 秒没有任何消息就当成断了。电脑睡醒也要很快发现（看时钟跳了没有）。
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
- 图要好看：对齐 OKX、TradingView 那种水准。坐标刻度取整、价格标签不重叠、最新价有一条虚线和标签、两根线之间清楚、中文清楚、明暗两套。参考 `/tmp/gw-arch/page/page.js` 里网页版的画法和 `/tmp/gw-arch/real/data.json` 里的真数据。
- 时间按这台电脑的时区显示。默认绿涨红跌，在主题里改一处。

---

第 3 层往上的接口，等第 2 层验过了再写在这里。
