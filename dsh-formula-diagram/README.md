# 公式成图 · Formula Diagram（DSH Web 插件）

把一组**数学 / 数据流表达式**自动画成用户参考图那种黑白信号流图：

- 输入在顶部、输出在底部；圆角矩形表示函数块，圆圈 `× / + / −` 表示算子；
- 同名信号自动共享（fan-out 带结点圆点），长连线自动绕行、不穿框；
- 一个表达式块可以有多个输出（`matrix_mult` 等），用元组解构接收；
- **D 触发器**：`[n-1]` / `[n-k]`、寄存器 `<=`、显式 `D(x)` / `DFF(...)` 等写法都会
  画出 D/Q/时钟符号；递归信号自动形成 `Q → 组合逻辑 → D` 的反馈环；
- **DFF 复位 / 使能 / 多比特**：`en=`、`rst=`（或 `reset=`）、`clk=`、`width=` 画出
  EN / RST / 时钟引脚与 `[W-1:0]` 位宽标注（控制引脚名是标签，不自动画控制网络）；
- **参考图手写风格**：`@style reference` 使用内置 Comic Neue Bold 手写体、尖角
  方框/连线、较粗线宽与更大的标签；默认 `clean` 保持原来的整洁风格；
- **自定义输入端口朝向**：`@ports 目标 = left, top` 等可把某个算子/方框的输入放到
  上 / 左 / 右边缘，更接近参考图里从侧面进线的画法；
- 输入 `inv_square`、`inv`、`square root`、`matrix_mult` 等函数会变成对应标签的
  方框；`a / b` 自动画成 `inv(b)` 块 + 乘法圆；
- 实时预览，可导出 **SVG**、**自包含 TikZ**，或把 `.tex` + `.svg` 保存到工作区；
- **与 TikZ 编辑器联动**：在 TikZ 编辑器里打开目标图后点「公式成图」，在浮层里
  生成并一键「插入当前 TikZ 图」。

这是给现有 DSH Web 用的独立插件，不改动 RTL / 图件；它和 **TikZ 图编辑器**
互补：保存出的 `.tex` 可以直接在 TikZ 编辑器里继续手工调整。

本插件位于仓库 [lbin522/dsh-tikz-editor](https://github.com/lbin522/dsh-tikz-editor)
的 **`dsh-formula-diagram/`** 子目录；TikZ 编辑器（companion）在仓库根目录。

> **状态**：0.2.0，已安装到本机 `web` profile。刷新 DSH 页面后，侧栏 **更多** →
> **公式成图**；在 TikZ 图编辑器里还有「公式成图」按钮，可把图插入当前打开的图件。
> 首次使用/升级说明见 [INSTALL.md](INSTALL.md)；语言与接口的权威约定见
> [DESIGN.md](DESIGN.md)。

![参考示例（引擎输出，reference 手写风格 + 自定义端口）](docs/engine-root-solver.png)

![DFF 反馈环（引擎输出）](docs/engine-iir-feedback.png)

![DFF 使能 / 复位 / 多比特示例（引擎输出）](docs/engine-dff-controls.png)

## 1. 界面

主面板（侧栏「更多」→「公式成图」）：

- **左侧**：示例按钮、源码编辑器、诊断（错误/警告，带行列）、可展开的语法速查；
- **右侧**：名称输入、`保存到工作区`、`复制 TikZ`、`下载 SVG`、`下载 TikZ`，下方是白底
  图纸预览；图下方显示节点/DFF 数量与输入→输出摘要；
- 顶部工作区选择器决定保存位置；首次打开会跟随当前会话的工作区；
- 输入有误时保留上一份有效预览并提示「预览已过期」；改对后自动恢复；
- 预览和复制/下载都用同一份 `renderSource()` 结果（SVG 与 TikZ 坐标、标签完全对应）。

保存位置固定为 `<工作区>/design_solution/figures/formula/<name>.tex` 与同名 `.svg`
（`name` 可在界面里改；已存在时询问是否覆盖）。`.tex` 头部带标题和生成器版本，
正文用 `%` 注释附上源码，方便以后对照。

快捷键/交互细节以界面提示为准。复制 TikZ 使用 `navigator.clipboard`；不可用时
会提示改用下载。面板布局在窄屏（约 < 900px）会改为上下排布。

**从 TikZ 编辑器打开浮层（插入当前图）**：在 TikZ 图编辑器中打开一个 `.tex` 图件
（主面板，不是独立窗口），点顶部「公式成图」按钮。公式成图以全屏浮层打开，底下的
图编辑器保持挂载；生成后点浮层顶部的「插入当前 TikZ 图」，自包含片段会插入到当前
图的视图中心并选中，可直接拖动。插入不改目标 `.tex` 的导言区；如果当前图不是
`[x=1mm,y=1mm]` 坐标系，图形尺寸会按该图的坐标比例缩放。没有打开图件/编辑器桥接
未就绪时按钮不出现；公式成图插件未启用时 TikZ 编辑器会显示本地化错误。

## 2. 快速上手：参考图同构示例

默认示例是 `root-solver`，与用户给出的参考图同构，并已启用 `@style reference`
与 `@ports` 端口提示，因此手写体、尖角方框/连线、从左右侧进线的风格都更接近原图：

```text
# 参考图：根求解数据流（与用户参考图同构）
# 参考手写体 + 端口朝向提示；inv(f2) 被两条支路共享；matrix_mult 输出 3 条线
@style reference
@title "Root solver datapath"
@inputs f1, f0, f2
@outputs root1, root2, Tr, root2nd
@label f1 = "f_1"
@label f0 = "f_0"
@label f2 = "f_2"
@label root1 = "root 1"
@label root2 = "root 2"
@label Tr = "Tr"
@label root2nd = "2^{nd} order\nroot"

inv_sq = inv_square(f1)
p = f0 * f2
@ports p = top, right
t = inv_sq * p
@ports t = left, top
i2 = inv(f2)
s = f1 * i2
@ports s = top, right
u = f0 * i2
@ports u = top, left
(r1b, r2b, Tr) = matrix_mult(t)
root1 = s * r1b
@ports root1 = left, top
root2 = root1 * r2b
@ports root2 = left, top
root2nd = sqrt(u)
```

生成结果（引擎输出；实际预览在 DSH 页面）：

- `f1` 同时驱动 `inv square` 块与 `s` 乘法器；`f2` 同时驱动 `p = f0*f2` 与
  `inv(f2)`，`i2` 再被 `s` 与 `u` 共享；
- 输入 `@ports` 把 `p` 的 f2、`t` 的 inv_sq、`s` 的 i2、`u` 的 i2、`root1`/`root2`
  的左输入放到侧边，外观上更接近参考图的手画走线；
- `matrix_mult` 一个块从底部出三条线：`r1b`、`r2b`、`Tr`；
- `root1 = s*r1b` 与 `root2 = root1*r2b` 逐级相乘，`root2nd = sqrt(u)` 走平方根块；
- `@outputs` 固定输出顺序；`@label` 让 `2^{nd} order\nroot` 带上标并换两行。

> 参考图里 `2nd order root` 在独立分支上略高、`root1` 与 `root2` 在同一行；本插件
> 仍采用自动分层布局，把所有输出统一放在底部一行，所以 `root2` 会落在 `root1`
> 下方、全图略高。节点/连接关系、标签、手写体、端口方向和尖角风格与原图一致；
> 这是有意的「自动布局」差异，不是逐像素复刻（见 §7）。

其他内置示例（界面示例按钮 / CLI `--list-examples`）：

| id | 演示 |
|---|---|
| `iir-feedback` | `y = x + a*y[n-1]`：自动 DFF 反馈环 |
| `fir-delay` | `h0*x + h1*x[n-1] + h2*x[n-2]`：输入 DFF 链、抽头求和 |
| `pipeline-register` | `q <= expr`：前向流水线寄存器（Q 送出，RHS 进 D） |
| `simple-expression` | `(a+b)/c + d^2`：加减乘除、平方、`/` 自动变为 `inv` 块 |
| `explicit-dff` | `q = D(x); r = D(q)`：显式 `D()` 一拍延迟链 |
| `dff-controls` | `q <= s with en=en, rst=rst_n, width=8` + `@clock i_clk`：带 EN/RST 引脚和 `[7:0]` 的多比特 DFF |

## 3. 语言速查

一行一个语句或指令；`#` 到行尾是注释；空行忽略。标识符可含 Unicode 字母、`_` 和
数字（`f_1`、`root2nd`、`α`）。

### 3.1 语句

```text
y = x + a * y[n-1]              # 组合/递归定义；[n-1] 自动插入 1 个 DFF
y[n] = x + a * y[n-1]           # 同上；LHS 的 [n] 只是提醒
q <= x + a * q                  # 寄存器：q 是 DFF 的 Q；RHS 驱动 D
(u, v, Tr) = matrix_mult(t)     # 多输出块，元组解构（也支持 [u, v]）
```

- 每个 LHS 名字只能定义一次；元组里不能有重复目标；`<=` 只能是单个裸标识符。
- 自由变量（从未出现在 LHS）是输入；默认输出是「没有被其它语句引用的 LHS」，
  按定义顺序；一个变量在**自己的语句**里出现不算被其它语句引用。
- 定义可以向前引用（先写 `y = a*x`，后写 `a = ...` 也可以）；组合环会报
  `lower/combinational-loop`。
- 大小写敏感；`D`、`delay`、`dff`、`reg` 只在**被调用**时是 DFF 原语，仍可作普通
  变量名。

### 3.2 表达式

优先级由弱到强：`+ -` → `* /` → 一元 `+ -` → `^`（右结合）→ 后缀 `[index]` →
原子。`{...}` 与 `(...)` 都可分组，所以 `x^{-1}`、`x^{1/2}` 可用。

| 写法 | 图上的样子 |
|---|---|
| `a * b` | 圆圈 `×`（二输入） |
| `a / b` | `inv(b)` 方框 + 圆圈 `×`；`inv(b)` 会 CSE 共享（`a/b` 与 `c/b` 共用一个 `inv`） |
| `a + b` / `a - b` | 圆圈 `+` / `−` |
| `-a` | 单输入圆圈 `−` |
| `a ^ 2` | `square` 方框 |
| `a ^ 3` | `cube` 方框 |
| `a ^ -1` | `inv` 方框 |
| `a ^ (1/2)` | `square` / `root` 两行方框 |
| `inv_square(a)` | `inv` / `square` 两行，中间有分隔线（composite 样式） |
| `square(a)`、`inv(a)`、`sqrt(a)`、`square_root(a)` | 对应的 `square`、`inv`、`square root` 方框 |
| 其它 `f(a, ...)` | 标签为函数名（下划线变空格，如 `my_block` → `my block`）的方框 |
| 常量 `2`、`3.5` | 算子输入端的局部常量引脚（短箭头 + 数字），不是顶部输入 |
| 整个 RHS 是常量 | 一个小 `const` 源节点 |

- 自定义函数和 `matrix_mult` 默认**不**做公共子表达式消除；内置算术、`square`、
  `inv`、`sqrt`、`inv_square` 和幂块会 CSE。DFF 永不合并。CSE key 按操作数
  顺序构造，不做交换律归一化（`x + y` 与 `y + x` 各画一个加法器）。
- `a ^ b` 中 `b` 不是数值常量时 → 两输入 `pow` 方框。
- 常量数值表达式只在识别幂的指数时做常量计算（`1/2`、`-1`）；不会把
  `2*3` 折叠成一个 6。
- 数值字面量必须是有限数（`1e999` 报 `parse/bad-number`）。

### 3.3 D 触发器（重点）

四种等价/互补写法：

```text
# A. 延迟记号：v[n-k] 表示把当前 v 延迟 k 拍（k 个 DFF 串联）
y = x + a * y[n-1]           # Q → ×a → +x → D 的反馈环；输出 y 是 + 的结果
p = x + x[n-1]               # 输入 x 后插 1 个 DFF，Q 作为 x[n-1]
fir = h0*x + h1*x[n-1] + h2*x[n-2]   # 输入 DFF 链 + 抽头

# B. 寄存器写法：q 是 Q，RHS 是 D；RHS 里的 q 读 Q；with 给 DFF 附加属性
q <= x + a * q               # 一阶累加；输出 q 取自 Q
acc <= acc + x with en = en, rst = rst_n, width = 8, clk = i_clk

# C. 显式 DFF 原语：返回 Q；位置参数是 D，命名参数是属性
d = D(x)
q2 = DFF(x + a * q2, en = en, rst = rst_n, width = 8, clk = i_clk)

# D. 一个 8 位、带使能/复位的累加器（控制名只是引脚标签）
@clock i_clk
s = x + a * q
q <= s with en = en, rst = rst_n, width = 8
```

DFF 原语别名：`D`、`delay`、`dff`、`DFF`、`reg`（各接受 1 个位置参数 D）。属性：
`en` 使能、`rst`/`reset` 复位、`clk`/`clock` 时钟、`width` 位宽（1..256 的整数值
字面量，如 `8`、`8.0`、`1e1`）；`@clock i_clk` 设全局默认时钟名（默认 `clk`）。
`en`/`rst`/`clk` 的值必须是裸标识符（如 `en`, `rst_n`），它们是**标签**而不是
数据引用：不会自动变成顶部输入、不会创建连线/节点，也不要求被定义。
`width=1` 不显示位宽；`width>1` 在 DFF 框内显示 `[W-1:0]` 并在 D/Q 端口画总线斜杠。
控制名显示时，第一个 `_` 之后的整体作为一个下标：`i_clk` → `i` + 下标 `clk`，
`rst_n` → `rst` + 下标 `n`，`clk_en` → `clk` + 下标 `en`；不含 `_` 的名字原样显示
（SVG/TikZ/片段一致；不能显示字面下划线）。

语义与画法：

- 延迟缓存：同一基信号的相同延迟共享一条 DFF 链；两个不同别名最后指到同一逻辑
  信号时，可能各有一条链（不会错，只是多画一条）。
- `q <= expr` 的 `q` 以及 `y = ...` 中的当前 `y` 是别名；`y[n-1]` 之类的延迟
  从该别名取信号，因此能画出真正闭合的反馈环。
- DFF 符号：左边 `D` 输入、右边 `Q` 输出，带边沿三角形与时钟字样（默认 `clk`，
  或 `@clock` / `clk=` 指定的名字）；`D` 端口是左侧端口，`Q` 是右侧端口。反馈线从
  Q 出发绕右侧外通道回到上方目标。
- 带属性的 DFF 会放大为 112×88 的符号：左下有 `EN` 引脚（左侧短引线 + 外部信号
  名），底部有 `RST` 引脚（底部短引线 + 外部信号名），时钟三角在左侧；`width>1`
  时顶部有 `[W-1:0]`、D/Q 端口有总线斜杠。**这些控制引脚只是符号上的短引线和
  标签，不画控制网络**；若控制信号本身也参与数据运算，照常作为自由输入/组合
  信号出现在数据图中。
- **多比特是 DFF 的位宽标注**：`width` 只改变 DFF 符号/位宽文字与总线斜杠，不对
  数据做位宽推断、位切片、符号扩展或总线运算；`matrix_mult` 等仍是黑盒。需要真实
  总线/多比特运算语义时请把总线当作黑盒端口，或手工 TikZ。
- DFF 不是多时钟域/复位域模型：每个 DFF 只显示自己的时钟引脚名，不检查时钟/复位
  网络，也不生成时钟树或复位同步器；所有 DFF 的抽象时序仍是「每拍更新」。
- 不支持 `x[n+1]`、`x[m]`、`x[n-1.5]` 或 LHS 的非 `[n]` 索引；单条延迟链最多
  `k = 16`（`x[n-17]`、`x[n-1000000000]` 等以 `lower/too-large` 拒绝，避免把图
  画爆；16 抽头链约 2056×2018 px，正好在预览尺寸上限内）。
- 预览尺寸保护：布局结果超过 **3600×5000 px** 时 core 报 `layout/too-large`，
  不生成 SVG/TikZ；请减少抽头/分支或拆成多张图。该保护只影响渲染，不会改变
  源码语义；CLI 也遵循同一保护。

### 3.4 指令

```text
@title "Root solver datapath"       # 仅元数据（用于保存名/预览标题，不画进图）
@inputs f1, f0, f2                  # 精确的输入顺序；缺一个活跃自由输入会报错
@outputs root1, root2, Tr, root2nd  # 精确的输出顺序；必须已定义
@label root1 = "root 1"             # 覆盖显示标签；未知名字只给 warning
@label root2nd = "2^{nd} order\nroot"
@style reference                    # clean（默认）| reference（手写参考风格）
@clock i_clk                        # 所有 DFF 的默认时钟标签（默认 clk）
@ports p = top, right               # 把产生 p 的节点输入端口放到上/右边缘
@ports t = left, top                # 输入按算子/方框的输入顺序排列；auto 表示默认 top
```

- `@inputs` 只列活跃输入；列了未使用的输入会被省略并告警。不写时按源码中首次出现
  的顺序。
- `@outputs` 可以指定内部节点作为输出（例如把一个抽头引出来）；不写时推断叶子。
- `@label` 可作用在输入/输出变量上；对内部变量无效果并告警。未知指令、重复
  `@inputs`/`@outputs`、同一名字重复 `@label`、格式错误都是错误。
- 标签 markup：`_` / `^` 后接 `{...}` 或单个字符是下标/上标；`\n` 换行。
  在 `clean` 风格里，输入角色用斜体数学字体、输出角色用直立无衬线字体；在
  `reference` 风格里所有节点/连线标签统一用 Comic Neue Bold 手写体（输入也直立）。
  标签中的 `& < > % # _ ^ { } $ ~ \ |` 等特殊字符在 SVG/TikZ 中都会被转义；
  `@title`/`@label` 字符串不接受原始 C0 控制字符（`\n` 换行仍可用）。
- `@ports 目标 = 侧边, ...`：`目标` 是某个定义变量（多输出方框可用任意一个元组
  目标名）；`侧边` 为 `top`、`left`、`right` 或 `auto`。列表按该节点的输入顺序
  对应（算子按操作数顺序，方框按调用参数顺序），可只写前几个，其余默认 `top`；
  `auto` 等价于 `top`。目标必须是产生 `mul` / `add` / `block` 的定义；别名、
  自由输入、DFF、常量都会报 `lower/bad-ports`；同一节点收到冲突的端口列表也会
  报错。**输出端口朝向不可自定义**：圆圈/方框的输出仍在底部，DFF 的 Q 在右侧。
- `@style` 只接受 `clean` / `reference`；`@clock` 只接受一个标识符；`@ports`
  每行一个目标。重复 `@style`/`@clock`、未知/格式错误的指令是
  `parse/duplicate-directive` / `parse/bad-directive`；重复 `@ports` 对同一目标
  可在 lower 合并（必须一致）。

### 3.5 错误与警告

源码错误返回结构化的 `{severity, code, message, line, column}`；常见：

- `parse/*`：`unexpected-token`、`unexpected-eof`、`invalid-index`、`invalid-lhs`、
  `bad-directive`、`bad-label`、`duplicate-directive`、`unterminated-string`、
  `bad-character`、`too-deep`、`bad-number`；
- `lower/*`：`duplicate-definition`、`tuple-requires-call`、`register-tuple`、
  `register-indexed`、`lhs-index`、`combinational-loop`、`unknown-output`、
  `missing-input`、`no-outputs`、`empty`、`too-large`，以及 v0.2 的
  `bad-option`（DFF 属性/命名参数不合法、命名参数用在非 DFF 调用、`with` 用在
  非寄存器语句等）和 `bad-ports`（`@ports` 目标/数量/冲突不合法）；
- warning：`unused-input`、`unused-label`、`dead-code`、`label-on-internal`。

界面把行列 + 消息 + code 列在左侧；CLI 写到 stderr；Host 保存接口返回 HTTP 422 +
`diagnostics`。

## 4. 命令行（agent / 脚本）

`cli.mjs` 复用同一套生成器（与 UI 完全同源），是给 agent、shell、CI 的入口：

```bash
# 用内置示例生成 SVG + standalone TikZ
node cli.mjs --example root-solver --svg /tmp/root-solver.svg --tikz /tmp/root-solver.tex

# 从文件生成；--out 会写 <dir>/<name>.svg 和 <dir>/<name>.tex
node cli.mjs my_diagram.fd --out ./out --name my_diagram

# 仅校验，输出 JSON 元数据/诊断（适合 agent 读取结果）
node cli.mjs my_diagram.fd --check
cat my_diagram.fd | node cli.mjs --check-stdin

node cli.mjs --list-examples
node cli.mjs --help
```

- 退出码：`0` 成功；`1` 源码/用户错误；`2` 用法或内部错误。
- 只写 `--svg -` 时把 SVG 写到 stdout（诊断在 stderr），方便管道。
- 不写输出参数时至少要有 `--check` / `--check-stdin` / `--out` / `--svg` / `--tikz`
  之一，否则退出 2。
- CLI 不依赖 DSH/浏览器；只需要 Node（≥20）。`package.json` 的 `bin` 把
  `formula-diagram` 指向它。
- 无头环境需要 PNG 时，可把生成的 SVG 交给浏览器或 `sharp`/`resvg` 等工具；
  本插件不捆绑光栅化依赖。

## 5. 导出与真实构建

- **SVG**：独立、无外部脚本/网络引用；白底黑线，含 `<title>`/`<desc>` 和
  `role="img"`；浏览器可直接看，也可作为文档插图。`clean` 风格不内嵌字体；
  `reference` 风格把内置 Comic Neue Bold 以 data URI 的 `@font-face` 嵌进 SVG
  （根节点带 `data-style="reference"`），因此下载后在浏览器里仍是手写体。
  Firefox 的 `<img>` 预览已实测（见 §9）；librsvg 等不支持 SVG 内嵌字体的查看器
  会退回到系统 sans；若目标浏览器不支持内嵌字体会退化为 Comic Neue/Comic Sans
  系统回退或 sans。
- **TikZ**：完整 `standalone` 文档；`clean` 只用 `tikz`、`amsmath`、`arrows.meta`；
  `reference` 额外加载 `\usepackage[sfdefault]{comicneue}`（Comic Neue 的 LaTeX
  字体包；Tectonic 会按需下载，普通 TeX Live 需已安装该包）。坐标按 Layout 绝对
  位置导出（`0.24 mm/px`），y 轴向下；样式/线宽/箭头/标签与 SVG 对应，圆圈的
  `× / + / −` 也画成线条（与 SVG 一致）。不依赖项目 `.sty`，可单文件编译。用文件
  头的 `% ---- source ----` 注释保留源码（最多保留 400 行；更长的源码会以
  `% … (N more source lines)` 截断）。
- 用 Tectonic 编译（命令按你的环境调整缓存/路径）：

  ```bash
  export TECTONIC_CACHE_DIR="${TECTONIC_CACHE_DIR:-$HOME/.cache/Tectonic}"  # 可选
  tectonic -X compile --outdir /tmp my_diagram.tex
  ```

  也可以把 `.tex` 放进项目 `figures/tikz` 布局，用项目 `build_fig.sh` 构建（保存位置
  默认在 `design_solution/figures/formula/`，可自行拷贝）。 
- **字体/Unicode**：`clean` 风格的 SVG 支持任意 Unicode 标签，使用本机字体回退
  （浏览器 STIX/Noto/DejaVu 等；本机已验证 Greek/CJK 标签可显示）。`reference`
  风格的内置手写体只覆盖 Latin（ASCII + Latin-1）；Greek/CJK/emoji 会走系统回退
  （SVG）或按 `\textsubscript`/文本回退（TikZ/fragment），手写感会丢失。TikZ 默认
  只保证 ASCII/Latin 标签；**Greek 和 CJK 标签不会报错，但 Tectonic 会告警并
  缺字**（实测 α/β 与中文均如此）。要让含 Greek/CJK 的 `.tex` 正确显示，需要用
  `fontspec`/`xeCJK` 等配置字体；插件生成的独立文档不默认加载这些设置。含非
  ASCII 标签时建议使用 SVG，或手工给 `.tex` 补字体设置；CLI/UI 不会因此报错。
- **插入片段**：`renderSource(source, {fragment:true}).fragment` 是居中的自包含
  TikZ 片段（无导言区、无自定义样式、无 `arrows.meta`，箭头画成开 V 线）。供
  TikZ 编辑器插入当前图。`reference` 风格的标签在片段里用内置字形的 TikZ 路径
  （不依赖目标文档加载字体），因此插入后仍是手写体；`clean` 风格标签是普通
  `\node` 文本。片段假设目标图使用 `[x=1mm,y=1mm]`；输出坐标以 (0,0) 为中心，
  y 向上。TikZ 编辑器里的「插入当前图」使用此片段。
- 颜色只有白纸 + 近黑墨色，跟参考图同类；不做彩色主题（插件 UI 本身遵循 DSH
  深/浅主题 token）。

## 6. 与 TikZ 图编辑器配合

- 保存出的 `.tex` 是普通图件；如果它在现有 TikZ 编辑器的文件列表里，打开即可
  继续拖拽/编辑。生成器不会改写别的文件。
- **插入当前图（v0.2）**：在 TikZ 编辑器中打开目标 `.tex`（主面板，不是独立窗口），
  点顶部「公式成图」；公式成图以浮层打开（底下编辑器保持挂载、不会丢未保存改动）。
  浮层顶部有「插入当前 TikZ 图」：它用当前源码重新生成自包含片段，调用 TikZ
  编辑器的插入桥（`insertSnippetsAtViewCenter`），插入到当前视图中心并自动选中、
  标记为未保存。插入后按需点「保存到项目」。浮层可关闭/按 Esc。
  - 若你已有旧的 TikZ 编辑器（v0.1.0），可应用 `integrations/tikz-editor/formula-integration.patch`
    （仅改 `client.js`），或直接安装随附的更新版 companion 插件；见
    [integrations/tikz-editor/README.md](integrations/tikz-editor/README.md)。
  - 该联动使用两个同页全局接口：公式成图浮层提供
    `window.__DSH_FORMULA_DIAGRAM_OPEN__()`，TikZ 编辑器提供
    `window.__DSH_TIKZ_EDITOR_INSERT__({tikz, anchor:{x:0,y:0}, group:true})`。
    这是两个已安装插件之间的轻量协作，不改 TikZ 编辑器原有保存/构建/图元逻辑。
  - 限制：只有主面板的 TikZ 编辑器有按钮并暴露插入桥；TikZ 编辑器的「独立窗口」
    （popout）没有该按钮/插入桥（popout 是独立页面，不能访问主窗口的公式成图浮层）。
    在非 `[x=1mm,y=1mm]` 图件里插入会按目标缩放；如果当前图没有打开或编辑器桥接
    未就绪，TikZ 编辑器按钮不会显示；若公式成图插件被禁用，按钮会显示本地化错误。
  - 插入内容不修改目标 `.tex` 的导言区，也不引入 Comic Neue 字体包：手写标签是
    路径，箭头是显式线条。
- 在 TikZ 编辑器里手工改过 `.tex` 后，再点「公式成图」的保存会覆盖同名文件；
  需要保留手工版本时改个名字或先备份。
- 两个插件仍是独立 bundle（`@local/formula-diagram` 与 `@local/tikz-editor`）；
  本版本为联动在 `@local/tikz-editor` 的 `client.js` 中加了按钮/插入桥（见
  [INSTALL.md](INSTALL.md)），卸载其一不会破坏另一个的基本功能。
## 7. 典型限制 / 非目标（v0.2）

- 不是计算机代数系统：不做符号化简、因式分解、求解、展开；表达式按写出的结构
  画（仅做 CSE 和除法→`inv` 的语法糖）。
- 不支持任意 LaTeX 数学公式、矩阵/向量字面量、总线/位切片、时钟/复位/使能网络、
  多比特运算。`matrix_mult` 是多输出黑盒：参数是数据输入，输出数量由元组解构
  决定，不检查维度。`width` 只是 DFF 的位宽标注；不做位宽推断/裁剪/扩展。
- DFF 的 `en`/`rst`/`clk` 是**引脚标签**：不生成控制网络、不检查控制信号是否
  被驱动；也不表示复位/使能时序、扫描链、时钟域或复位域。没有复位/使能的延迟
  链（`[n-k]`）用 `@clock` 默认时钟、无 en/rst；要带 en/rst 请用 `DFF()` 或
  `q <= ... with ...`。
- 所有输出统一在底部一行；`root1`/`root2` 这类「后者依赖前者」的输出会分层上下
  排列，而不是像参考图那样同一行水平相连（见 §2 说明）。版式是自动分层，不是
  逐像素复刻；同一张图换输入/端口顺序可能改变布局。
- 自动布局是分层的严格上下走向；`@ports` 可把**输入**端口放到上/左/右边缘，
  但**输出端口朝向固定**（圆圈/方框朝下、DFF Q 朝右），也没有同层水平边（例如
  `root1 → root2` 仍会让 `root2` 落到下一层）。输出顺序由 `@outputs` 固定；
  输入顺序若与运算配对不一致，顶部可能仍有交叉线。旁路列按 12/24/36 px 错开，
  **每个侧边最多 3 个输入**（4 个及以上可能挤到邻节点空隙；暂不支持/未测试）。
- **控制引脚名的下划线显示约定**：`en`/`rst`/`clk` 是标识符，但显示时第一个 `_`
  之后的整体作为下标：`i_clk` → `i` + 下标 `clk`，`rst_n` → `rst` + 下标 `n`，
  `clk_en` → `clk` + 下标 `en`；不含 `_` 的名字原样显示。这是显示约定（同样应用于
  SVG / TikZ / 片段），不是信号名的一部分，也不能显示字面下划线（需要字面下划线
  时请用 `@label` 给数据信号自定义，或手工 TikZ）。控制名较长时 DFF 会加宽（时钟名
  特别长时），EN/RST 的名称不参与避障，过长的 `en` 名可能伸进左侧空隙并碰到邻居/
  连线；DFF 引脚本身仍只是标签，不参与任何网络。
- 布局是自动的（分层 + 重心排序 + 对齐 + 正交走线），不是手工美化；极端
  交叉的图建议拆成多张或用 TikZ 编辑器微调。DFF 反馈走右侧外通道，多反馈环时
  会自动分道。
- 不提供「从已保存的 .tex 反向解析源码」；生成器是单向 source → 图。源码可留在
  `.tex` 头部注释中供对照。
- SVG/TikZ 没有交互式拖拽；交互式编辑请用 TikZ 图编辑器。插入的是普通 TikZ
  图元（`\draw`/`\node`/`\fill` 路径），可以在 TikZ 编辑器中拖动/修改；`reference`
  风格的手写标签是字形路径，不是可改字的文本节点（改标签请回公式成图重新生成）。
- `@style reference` 的 standalone TikZ 依赖 `comicneue` LaTeX 包；目标环境没有
  这个包时请用 `clean` 风格、SVG，或先安装该包。插入片段不依赖它。

## 8. 实现结构与测试

`lib/` 分层（详见 [DESIGN.md](DESIGN.md)）：

```
source ─parse.mjs─▶ Program ─lower.mjs─▶ Graph ─layout.mjs─▶ Layout ─render-svg.mjs─▶ SVG
                                                              ├─render-tikz.mjs─▶ standalone TikZ
                                                              └─render-tikz-fragment.mjs─▶ 插入用 TikZ 片段
core.mjs = parse → lower → layout → render，含诊断收敛
hand-font.mjs / hand-paths.mjs = 内置 Comic Neue Bold（SVG 内嵌字体 + 片段字形路径）
```

- 浏览器安全模块（`parse/lower/layout/render/text/errors/core/examples/hand-font/hand-paths`）
  不依赖 Node 内置；Client 从 `/x-formula-diagram/lib/core.mjs` 动态 import；
- Host 半只用 Node 标准库；`lib/server.mjs` 与 DSH 解耦，测试用真实 loopback
  HTTP 服务器覆盖认证、路径限制、覆盖保存等；
- `client.js` 是纯 JS DSH Client 插件，无构建、无 npm 运行时依赖；v0.2 增加
  `shell.overlay` 浮层宿主及插入动作；
- v0.2 与 TikZ 编辑器的联动改动了 companion `dsh-tikz-editor/client.js`：顶部「公式成图」
  按钮 + `window.__DSH_TIKZ_EDITOR_INSERT__` 插入桥（细节见 §6/§9 与
  [INSTALL.md](INSTALL.md)）；TikZ 编辑器的保存/构建/图元功能不变。补丁和安装说明见
  [integrations/tikz-editor/](integrations/tikz-editor/)；发布仓库同时提供更新后的
  companion `dsh-tikz-editor` 仓库/发行包。

测试矩阵见 `tests/`：

| 文件 | 覆盖 |
|---|---|
| `parse.test.mjs` | 词法/语法/指令/错误/对抗输入；v0.2 命名参数、`with`、`@style/@clock/@ports` |
| `lower.test.mjs` | CSE、DFF、反馈、别名、推断、错误、常量；v0.2 DFF 属性、时钟、端口提示、`bad-option`/`bad-ports` |
| `layout.test.mjs` | 确定性、正交走线、不穿框、DFF 外通道、输出/输入存在性；v0.2 reference 风格、DFF 控制引脚、左右输入端口、不变量 |
| `e2e.test.mjs` | 渲染全部示例、参考图结构、DFF 计数、注入转义、格式/调试；v0.2 reference 手写体/片段/端口 |
| `server.test.mjs` | Host 路由/认证/路径限制/保存/覆盖/静态 lib |
| `client-load.test.mjs` | Client 工厂加载、交互、中英文、浮层宿主与插入动作（mock loader/TikZ 桥；不替代浏览器） |
| `review-verifier.test.mjs` | 独立 verifier 复核：参考图同构、DFF/反馈、布局不变量、注入/原型名、路径与授权、V1–V3 回归；v0.2 复核见 `docs/review-verifier.md` |
| `hand-paths.test.mjs` | 手写字形路径：字形覆盖、轮廓/包围盒/步进、居中/基线/上下标、mm/y-up 转换、fallback、Tectonic 编译与挖空验证 |
| `docs/engine-*.png` | 引擎级真实 SVG→PNG 预览（reference root-solver、dff-controls、clean 示例与边界；非 UI 截图；clean SVG 与 v0.1 逐字节一致） |
| `docs/ui-harness-*.png` | 组件级 headless Firefox 预览（真实 client/core/主题 CSS；Host API/TikZ 编辑器 mock；非 DSH 实机截图） |

运行：

```bash
cd dsh-formula-diagram
node --test tests/*.test.mjs
# 当前：767 tests / 767 pass（parse 566、lower 94、layout 26、e2e 21、server 9、client 24、review 10、hand-paths 17）
```

### 验证状态（如实）

- **自动测试**：`node --test tests/*.test.mjs` 共 **767 tests / 767 pass / 0 fail**
  （parse 566、lower 94、layout 26、e2e 21、server 9、client 24、review 10、
  hand-paths 17）。独立 verifier 在 v0.2 末复核时看到相同的 767/767；初次发现
  的 2 个中危文档项（0.2.0 tarball 未构建、README 计数/示例数陈旧）与 1 个低危
  标签项（控制名下划线）已修复，详见 `docs/review-verifier.md` 的 v0.2 节。
- **CLI / 编译**：`--version` = 0.2.0；`--list-examples` 7 个；CLI 生成的 7 个
  standalone `.tex` 全部通过本机 Tectonic 编译（含 reference root-solver 的
  `comicneue` 与 dff-controls 的 EN/RST/`[7:0]`）；干净示例与 v0.1 的 SVG
  逐字节一致。独立 verifier 复核：7 个示例重新生成的 SVG 与 `docs/engine-*.svg`
  逐字节一致。
- **手写体/片段**：root-solver reference 片段 105,512 字符、62 个字形 fill、
  0 个 `\node`、无导言区/`arrows.meta`；dff-controls/iir 片段是普通文本节点；
  新生成的 3 个片段在最小 `[x=1mm,y=1mm]` 宿主图中 Tectonic 编译 0 error/0 missing；
  verifier 用独立布局检查器复核了 7 个示例（含 6 个 `@ports` 侧端口提示、extended
  DFF 几何、feedback/dot/正交/不穿框）。
- **独立 verifier（v0.1）** 曾复核参考图同构、DFF/反馈、66 个程序的布局不变量、
  注入/原型名/路径/授权；发现的 3 个低危缺陷（math 标签 `~` 的 TikZ 转义、C0
  控制字符进入标签/标题、符号链接输出目录逃逸）已修复，10 项回归测试保留且
  通过；v0.2 复核再次独立验证 V1–V3 仍关闭。完整记录见
  `docs/review-verifier.md`。
- **独立 verifier（v0.2）** 复核了 74 个解析/降低对抗用例、7 示例布局/编译/
  字节一致、reference 与用户参考图对照、片段宿主编译、浮层/编辑器契约、路由/
  profile/版本；其 F1（tarball）、F2（README 计数）、F3（控制名下划线下标）已
  在本轮 Lead 收尾中修复；F4（外部 harness 并行负载下 1 次 flake，隔离与后续
  两次合并运行 23/23）仅影响 /tmp harness，不影响仓库测试。TikZ 编辑器集成
  harness（非仓库）23/23 + 8/8 mutants killed；证据在
  `docs/evidence/tikz-integration/`。
- **安装 / 实机注册（只读核对）**：`plugin_manager set_bundle` 关闭→开启（v0.2
  运行时）返回 `application: applied` 两次，无 restart-required/警告；profile 中
  `@local/formula-diagram` 与 `@local/tikz-editor` 均为 link。`Slots.listSubTree`
  显示 `shell.overlay` 的 `formula-diagram.overlay`（order 100, active）、
  `sidebar.panellist.actions` 的 `formula-diagram`（order -13）与 `main` 的
  `formula-diagram` active；`/x-formula-diagram`、`/api/health`、
  `/api/workspaces`、`/lib/hand-paths.mjs`、`/lib/render-tikz-fragment.mjs` 对
  未认证请求返回 401，同服务未知顶层路径返回 404。
- **UI 视觉证据**：无壳 headless Firefox + 真实 `client.js`/`core.mjs`/
  `examples.mjs`/`render-tikz-fragment.mjs`/DSH 主题 CSS（Host API、TikZ 编辑器
  背景与插入桥为 mock）覆盖 10 个场景，0 控制台错误；成功插入 payload 为真实
  105,512 字符片段；手写体在 data-URL `<img>` 中渲染；失败路径显示
  `Insert failed: …`。截图在 `docs/ui-harness-*.png`。这是组件级真浏览器预览，
  **不是 DSH 实机页面截图**，也不替代真实 sidebar/TikZ 编辑器点击验收。
- **未验证项**：执行环境没有可控制的已连接浏览器，因此没有做 DSH 实机页面
  截图/点击（打开 TikZ 编辑器 → 「公式成图」→ 浮层 → 插入当前图 → 真实编辑器
  dirty/note → 保存），也没有在真实编辑器里粘贴 105 KB 字形路径片段（已做 mock
  签名调用 + 宿主图 Tectonic 编译 + 编辑器桥接 harness）；TikZ 编辑器「独立窗口」
  （popout）不支持该联动；真实 Host 保存写盘/CSP/主题上下文需刷新页面后由用户
  确认。引擎预览、组件级预览与 mock harness 不得当作 live 截图。
- **已知残余限制**：DFF 控制引脚只是符号标签，不画控制网络/不检查驱动；
  `width` 只做位宽标注；`@ports` 仅输入侧、每侧暂最多 3 个；控制名第一个 `_`
  之后整体作下标显示（`i_clk` → i 下标 clk）；reference 手写体只覆盖 Latin；
  standalone reference TikZ 依赖 `comicneue` LaTeX 包，插入片段不依赖；根求解
  示例仍把 `root1`/`root2` 分两层，而不是参考图的同一行。详见 §7。
- 详细记录（安装结果、测试计数、编译输出、已知粗糙点）见交付时的会话报告。


## 9. 界面预览（组件级，非 DSH 实机截图）

下列截图来自 ui-dev 的无壳 headless-Firefox 预览：真实 `client.js`、真实
`lib/core.mjs` / `lib/examples.mjs` / `lib/render-tikz-fragment.mjs`、真实 DSH
主题 CSS 和真实 React 18；仅把 Host API、TikZ 编辑器背景与插入桥替换为 mock。
v0.2 覆盖 10 个场景（含浮层打开/无插入目标/失败/成功插入/中文/深色/窄屏、
主面板手写预览、stale 等），**0 控制台错误**；截图同时保存在
`docs/ui-harness-*.png`。它们是组件级真浏览器预览，
**不是 DSH 实机页面截图**，也不替代在真实 sidebar/TikZ 编辑器里的点击验收：

- 成功插入路径的实际 payload 为 105,512 字符的 reference 片段（真实引擎生成，
  无导言区、`anchor:{x:0,y:0}`、`group:true`）；
- 手写体在数据 URL `<img>` 中由 Firefox 正常渲染（SVG 内嵌 Comic Neue）；
- 浮层失败路径（mock 编辑器返回 `{ok:false, reason:'No TikZ figure is open.'}`）
  保持打开并显示 `Insert failed: …`。

![浮层：TikZ 插入模式（组件级无壳预览）](docs/ui-harness-overlay.png)

![中文浮层（组件级无壳预览）](docs/ui-harness-zh.png)

![主面板：手写参考示例（组件级无壳预览）](docs/ui-harness-panel.png)

![深色主题浮层（组件级无壳预览）](docs/ui-harness-dark.png)

![窄屏浮层（组件级无壳预览）](docs/ui-harness-narrow.png)

## 10. 许可

MIT（`LICENSE`）。生成器核心、SVG/TikZ 渲染、示例与文档为本项目原创。

v0.2 起捆绑 **Comic Neue Bold** 字体（`assets/fonts/ComicNeue-Bold.ttf`，
SIL Open Font License 1.1，见 `assets/fonts/OFL.txt` 和
`THIRD_PARTY_NOTICES.md`），用于 `@style reference` 的 SVG 内嵌字体、TikZ
standalone 的 `comicneue` 字体包（来自用户 TeX 发行版）以及插入片段的字形路径
数据（`lib/hand-font.mjs`、`lib/hand-paths.mjs`）。除该字体外无第三方运行时
依赖；TikZ、Tectonic、Comic Neue LaTeX 包来自用户自己的 TeX 环境，不随插件
捆绑。可选的 `assets/fonts/build-hand-paths.mjs` 只在重建字形数据时使用
opentype.js（MIT，不随插件分发、不需要安装即可使用插件）；见
`THIRD_PARTY_NOTICES.md`。
