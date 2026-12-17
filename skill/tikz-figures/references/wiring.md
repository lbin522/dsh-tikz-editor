# 端口锚点接线（`icwire.sty`）

方框之间连线时，裸坐标是错的来源：端点会落在角点上、线会贴着边框走、线会从别的方框中间穿过。
`icwire.sty` 让连线只写"节点 + 引脚 → 节点 + 引脚"，端点永远落在方框的边上，并在编译期拦下三类几何错误。

- 依赖：只用 `tikz` + `calc`；加载顺序放在 `icfig` / `lineart` / `icblocks` / `icpatterns` **之后**
  （icfig 在场时取它的语义色与 `ic-data` 箭头；单独加载时用黑线 + `stealth` 箭头）。
- 只能在 `tikzpicture` 内使用（宏内部用 `@` 名字查节点）。
- 最小可编译示例：`assets/template-icwire.tex`（`sh build.sh template-icwire`）。

## 1. 六个宏

| 宏 | 作用 |
|---|---|
| `\icpin{节点}{引脚名}{边}{偏移mm}` | 在方框的 north / south / east / west 边上定义引脚坐标 `节点-引脚名`。偏移从边中点量起：north / south 沿 x（正 = 右），east / west 沿 y（正 = 上）。落点必须在边内且距两端角点 ≥ 1 mm。 |
| `\icwire[选项]{A}{a}{B}{b}` | 从 A 的引脚 a 画正交线到 B 的引脚 b。**4 个必填参数**，引脚留空也要写 `{}`。 |
| `\icbus[选项]{A}{a}{B}{b}{位宽}` | 同 `\icwire`，线型默认 `bus`，并标注位宽。 |
| `\ictap{坐标}{名字}` | 在坐标处画实心圆点（分接点），并把该点命名为 名字。 |
| `\icdot{坐标}` | 只要圆点，不命名。 |
| `\icport{坐标}{名字}{in\|out}{文字}` | 在坐标处画 8 mm 水平端口短线（带箭头）和文字；坐标被命名为 名字。`in`：文字在左、箭头指到坐标；`out`：文字在右、箭头从坐标指出。可选 `[style=]`。 |

"A 的引脚 a"怎么解析：① 坐标 `A-a` 已存在（`\icpin` 定义的，或 lineart 的 `name-in1` 之类）→ 用它；
② 否则按 TikZ 锚点 `(A.a)` 解析（`north` / `west` / `15` …）；③ 留空 → 节点 A 自身。
引脚名用连字符命名（`A-in1`），因为 TikZ 把 `(A.a)` 解释成"节点 A 的锚点 a"。

`\icwire` / `\icbus` 的选项：

| 选项 | 含义 |
|---|---|
| `style=` | 线型（TikZ 样式名）：`ic-data` / `ic-bus` / `ic-en` / `lwire` / `bus` / `dwire` …；默认 `icw-wire` |
| `route=` | `hv`（默认，先横后竖）\| `vh`（先竖后横）\| `direct`（直线，两端须同行或同列）。两端已对齐时自动走直线 |
| `label={..}` | 线上标注 |
| `labpos=` | 标注位置 0..1。默认：直线取中点 0.5；L 形线取第一段中点 0.25（`-|` / `|-` 的 0–0.5 在第一段，0.5 是拐点，0.5–1 在第二段） |
| `labside=` | `auto`（默认：横段 above、竖段 right）\| `above` \| `below` \| `left` \| `right` |
| `w=` | 位宽。纯数字自动补 bit（`12` → `12 bit`），已带单位原样（`12 bit`） |
| `labstyle=` | 标注样式，默认 `icw-label`（无遮罩）；icfig 在场时可用 `ic-elabel`（带纸色遮罩） |

## 2. 示例

```latex
\icpin{src}{q}{east}{0}                 % 源寄存器右边中点
\icpin{alu}{a}{west}{3}                 % 运算块左边、中点上方 3 mm
% 两端都在 east / west 且不同行：单个 L 形必有一段贴边框 → 中转点分两段
\coordinate (k1) at ($(src-q)!0.5!(alu-a |- src-q)$);
\icwire[style=ic-data, w=12]{src}{q}{k1}{}              % 同行，自动走直线
\icwire[style=ic-data, route=vh, w=12]{k1}{}{alu}{a}    % 先竖后横，横着接入
\coordinate (t) at ($(src-q)!0.25!(k1)$);               % 分接点：锚点派生坐标
\ictap{(t)}{sp}
\icwire[style=ic-data, route=vh, label={旁路}, labpos=0.75]{sp}{}{alu}{b}
\icbus{alu}{y}{k2}{12}
\icport{(src.west)}{pi}{in}{i\_d[11:0]}
```

走线方向怎么选（宏按首段 / 末段校验）：

| A 端所在边 | B 端所在边 | 可用的 route |
|---|---|---|
| east / west | east / west | `direct`（同行）；不同行时经中转点分两段 |
| east / west | north / south | `hv`（先横后竖） |
| north / south | east / west | `vh`（先竖后横） |
| north / south | north / south | `direct`（同列）；不同列时经中转点分两段 |
| 坐标（`\ictap` 命名点、端口） | 任意 | 不受约束 |

竖脊（一个网络带多个支路）：脊在方框**外侧**，每个引脚用 `route=vh` 横着接入。

```latex
\icwire[style=ic-data]{mux}{east}{rd}{d}
\coordinate (s1) at ($(mux.east)!0.5!(rd-d)$);
\ictap{(s1)}{sp1}
\icwire[style=ic-data, route=vh, w=15, labpos=0.75]{sp1}{}{rm}{d}
```

## 3. 编译期告警

| 告警 | 含义 | 改法 |
|---|---|---|
| 引脚贴角点或已越出边 | `\icpin` 落点距角点 < 1 mm 或在边外 | 把偏移改到边的中段 |
| 线端在方框角点 | 用了 `north east` 之类的角点锚点 | 用 `\icpin` 在边的中段定引脚 |
| 走线与所在边同向 | east / west 边竖着进出，或 north / south 边横着进出（线会沿边框走）。宏只看**首段**和**末段** | A 在 east / west 用 `hv`（首段横），B 在 east / west 用 `vh`（末段横），north / south 相反；两端对齐用 `route=direct`；两端同类边且不同行时经中转坐标分两段 |
| `route=direct` 会画出斜线 | 两端既不同行也不同列 | 改 `hv` / `vh`，或把引脚对齐 |
| 引脚名是控制序列（错误） | `\icwire` 少写了 `{}`，后面的记号被当成了引脚名 | 补上 `{}` |

包选项 `[strict]`（`\usepackage[strict]{icwire}`）把前四条告警升级为编译错误，并跳过那条线。

**宏不检查走线是否穿过第三个方框**——它只看两端。穿框由 SVG 几何 lint 兜底
（dig-ic-design 的 `check_figures.py`：`SVG-GEOM-THROUGH-BOX` / `-EDGE-OVERLAP` / `-CORNER-COLLINEAR`）。
出图后仍要跑 lint 并看 PNG。

## 4. 何时允许裸坐标

允许：

- 图例小图形、背景 / 分区装饰、尺寸线、坐标轴——不接方框的线；
- 方框**内部**的画法（lineart 的门电路、梯形轮廓）；
- 锚点派生坐标不算裸坐标：`(A.x |- B.y)`、`($(A)!0.5!(B)$)`、`([xshift=3mm]A.east)`、`($(A |- B)+(0,-8mm)$)`。

不允许：任何一端落在方框上、或贴着方框走的连线——用锚点或 `\icpin`。
lint 的 `TIKZ-BARE-END`（箭头终点是裸坐标）就是针对这类写法。

## 5. 常见错误

1. **少写 `{}`**：`\icwire{A}{a}{B}` 只有 3 个必填参数，TeX 会把下一个记号当引脚名。宏会明确报错。
2. **`|-` / `-|` 的右操作数带 `[yshift=…]`**：pgf 不支持（`No shape named '[yshift=…]B'`）。改成 `($(A |- B)+(0,-8mm)$)`。
3. **竖脊贴在寄存器边上**：脊与方框左边框共线。脊放在方框外侧，用 `route=vh` 横着接入。
4. **分接点不在任何线上**：`(A |- B)` 取到的点必须落在某条已有线段上，否则是悬空分接。
5. **标签压线**：`icw-label` 没有遮罩。线段太短时挪 `labpos` / `labside`，或用 `labstyle=ic-elabel`。
6. **绕行线忘了让开别的网络**：L 形线只有一个拐点，绕不过第三个方框时加一个中间坐标分段画。
7. **在 `tikzpicture` 外用**，或把 `icwire` 放在 `icfig` 之前加载：前者查不到节点，后者取不到语义色。

## 6. 选择器接线

选择器（mux）画成梯形：**数据输入一律接长竖边**（输入侧），每路一条线；**选择端接斜边**，每条斜边至多 1 个端点；
镜像画法（长竖边在右）同理。数据线与选择端并排在斜边上会被读成"全是选择端"；多输入选择器有多个选择端时，分到上下两条斜边。

`\icpin` 只用于方框的四条边，梯形不是节点：先在边上命名坐标，再照 §2"竖脊在外侧、`route=vh` 横着接入"接线。
下面片段只用到 `icfig` + `icwire` 的样式与宏，可直接放进 `assets/template-icwire.tex` 的 `tikzpicture`（坐标名与位置按图调整）：

```latex
% 4:1 选择器：左长竖边 x=0（y -10…10），右短竖边 x=12（y -4…4）
\draw[draw=icink, line width=0.45pt, fill=white] (0,-10) -- (0,10) -- (12,4) -- (12,-4) -- cycle;
\node[font=\fontsize{6}{7}\selectfont, text=icink] at (7,0) {4:1};
\coordinate (mx-in0) at (0,7.5);   \coordinate (mx-in1) at (0,2.5);      % 数据输入：长竖边，每路一个坐标
\coordinate (mx-in2) at (0,-2.5);  \coordinate (mx-in3) at (0,-7.5);
\coordinate (mx-sel) at (6,7);                                                % 选择端：上斜边 (0,10)–(12,4) 的中点
\coordinate (mx-out) at (12,0);                                               % 输出：短竖边中点
\coordinate (mx-sp) at (-8,12);  \draw[ic-data] (mx-sp) -- (-8,-12);          % 竖脊在选择器外侧
\icwire[style=ic-data, route=vh]{mx-sp}{}{mx}{in0}
\icwire[style=ic-data, route=vh]{mx-sp}{}{mx}{in1}
\icwire[style=ic-data, route=vh]{mx-sp}{}{mx}{in2}
\icwire[style=ic-data, route=vh]{mx-sp}{}{mx}{in3}
\coordinate (mx-ctl) at (-14,16);
\icwire[style=ic-en, route=hv, label={sel}]{mx-ctl}{}{mx}{sel}                % 先横后竖，竖着落到斜边
\coordinate (mx-o) at (26,0);
\icwire[style=ic-data, w=4]{mx}{out}{mx-o}{}
```

- 数据输入：坐标落在长竖边、距角点 ≥ 1 mm；每路一条线，末段横着进入长竖边（`route=vh`）。
- 选择端：坐标落在斜边中段；从上 / 下来用 `route=hv`（末段竖着落到斜边），从侧面来用 `route=vh`；首段 / 末段都不要顺着斜边走。
- 镜像：长竖边在右时数据从右侧接（末段仍横着进入长竖边），选择端照旧接斜边。

出图后跑 dig-ic-design 的 `check_figures.py`：斜边上有 ≥ 2 个线端点记 `SVG-GEOM-MUX-SLANT-INPUT`（WARN）。
