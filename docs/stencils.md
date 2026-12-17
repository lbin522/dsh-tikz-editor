# 图元库（侧边栏）· Stencil Library + 连接点 / 连线

把 `tikz-figures` 风格的常用电路图元放到编辑器左侧栏，点一下即可插入到当前画布视图中心并自动选中。每个图元都是**显式 TikZ 语句**（`\draw` / `\node` / `\fill`），不依赖任何组件宏；每个端口都带一个不可见的**命名锚点节点**（`\node[coordinate, inner sep=0pt] (and-out) at (5,0) {};`），可以用编辑器原生的 **Line / Arrow** 工具吸附连线，移动图元组时连线自动跟随。

- 侧栏界面：独立窗口（`popout.html`）和 DSH 面板（`client.js` 左侧「图件 / 图元」页签）都有。独立窗口支持完整的「＋ 添加自定义图元」表单、删除（`×`）；DSH 面板有「＋ 将选中内容存为图元」按钮（用 `prompt` 取名，保存到「自定义图元」分类），重命名/删除仍用独立窗口或直接改工作区 JSON5。
- 内置图元 **26 个**，全部在真实 XeLaTeX→dvisvgm 构建里验证过。总览见下图（`docs/stencils-gallery.png`）；连线效果见 `docs/stencils-connectors.png`。

![内置图元总览（真实构建）](stencils-gallery.png)

![连接点与自动跟随连线（真实构建）](stencils-connectors.png)

## 1. 界面与操作

独立窗口顶栏有「图元库 ◀ / ▶」按钮，可折叠/展开左侧栏（折叠状态记在 localStorage）。侧栏从上到下：

1. **标题行**：图元数量、`↻` 重新读取（含工作区 JSON5）、`◀` 收起。
2. **「＋ 将选中内容存为图元」**（醒目主按钮）：把画布当前选中的内容直接存为自定义图元——自动打开并填好下方表单（源码 + 锚点 + 四向连接点，名称预填「我的选区图元」，聚焦待改），确认后点「保存到图元库」。没有选中内容时会提示先在画布上点选/框选（组可整组选中）。
3. **提示**：点击插入、连线方法（Line/Arrow 吸附端口连接点，移动图元组时连线跟随）。
4. **搜索框**：按名称、说明、分类、id 过滤；计数显示 `匹配数/总数`。
5. **图元列表**：按分类分组——基础图元（8）、逻辑门（7）、**MUX 多路选择器（3）**、时序单元（3）、数据通路 / 运算与缓冲（5），以及用户自定义分类。每行左侧是缩略标记（`&`、`≥1`、`MUX`、`DFF`、`⊕`、`⊗`、`D`、`⊙` 等），右侧名称与说明（说明里列出全部端口锚点）；用户图元带「自定义」徽标与 `×` 删除。
6. **＋ 添加自定义图元**（手动代码表单）：名称、分类（或「＋ 新建分类…」）、说明、TikZ 代码；「从当前选区填入」、勾选「从选区填入时自动追加四向连接点」、清空、保存。

### 插入、拖动、连线

- **插入**：点击图元 → 在当前画布视图中心插入

  ```tex
  \begin{scope}[xshift=…pt, yshift=…pt]
    …图元显式 TikZ 语句 + 端口锚点节点…
  \end{scope}
  ```

  并把该 `scope` 设为选区。插入后即可**直接拖动**（`scope` 位移写成 `xshift/yshift`，源码干净）；方向键微调、`Delete` 删除；再次点击组内元素可单独编辑子图元，或在默认布局 Edit 菜单 **Ungroup**。
- **连线（Visio 式连接点）**：选工具栏 **Line (L)** 或 **Arrow (A)**，鼠标靠近图元端口会出现吸附圆点（锚点 overlay）；从端口锚点拖到另一个端口锚点，松手后生成如 `\draw[->] (and-out) -- (or-in1);` 的命名端点连线。也支持先画线，再把线端点的拖动手柄拖到锚点上吸附。**移动图元组时，端点引用命名锚点，连线自动跟随**；源码里连线保持 `(and-out) -- (or-in1)` 不变。
- **重名处理**：重复插入同一图元时，编辑器 `pasteStatements` 会自动重命名冲突的声明（第二个 AND 的锚点变为 `and-in3 / and-in4 / and-out2`），已有连线仍指向第一个图元；真实 XeLaTeX 构建里节点名在 `scope` 之间可见，所以根级连线和作用域内锚点可以正常编译。
- **注意**：编辑器在指针附近按“最近节点包围盒”显示吸附点。如果端口恰好落在另一个大节点（例如长标题文字节点）的包围盒内部，会优先显示那个大节点的吸附点——把图元放在不被标题/大文字节点覆盖的位置即可。
- **保存 / 构建**：插入/拖动/连线后出现「● 未保存」；「保存到项目」只把 `tikzpicture` 主体写回原 `.tex`（哨兵 `% == tikz-editor: end sentinel ==` / `\path;` 会剥离），导言区/样式不变；「构建 / 真实预览」照常运行项目构建脚本。
- 旧版编辑器构建（无 `insertSnippetsAtViewCenter`）会退化为追加到图末尾；重建 `editor-dist` 后不存在此情况。

### 选区 → 自定义图元（保留锚点 + 自动四向连接点）

1. 在画布上选中要保存的内容：一个组（点选图元，得到整段 `scope`，其中已有端口锚点）、多个子图元或单个图元。
2. 点侧栏顶部 **「＋ 将选中内容存为图元」**（或展开表单后点「从当前选区填入」）。
3. 表单自动填入：
   - **代码**：选中内容的源码（组会带 `\begin{scope}`，其中的命名锚点原样保留）；
   - **锚点**：选区包围盒中心（世界 pt），插入时该中心落在视图中心；
   - **四向连接点**（复选框默认勾选）：在选区包围盒的 N/E/S/W 追加显式 pt 坐标的锚点节点

     ```tex
     \node[coordinate, inner sep=0pt] (sel-north) at (cx, maxY) {};
     \node[coordinate, inner sep=0pt] (sel-east)  at (maxX, cy) {};
     \node[coordinate, inner sep=0pt] (sel-south) at (cx, minY) {};
     \node[coordinate, inner sep=0pt] (sel-west)  at (minX, cy) {};
     ```

     （坐标写作 `…pt`；若选区源码里已含 `(sel-north)`，自动改用 `sel2-*` 前缀）。这些点随图元组一起移动，连线可吸附到它们。
4. 改名称（默认「我的选区图元」）、选分类（默认自定义图元）、补说明，点「保存到图元库」→ 写入工作区 JSON5 并立即出现在列表中；点击即可插入，锚点随副本重命名自动避让。
5. 不需要自动连接点时取消勾选再点一次「从当前选区填入」；也可以直接在代码框里删改 `sel-*` 行。

### 自定义图元里自己写连接点

在 TikZ 代码里加一行即可：

```tex
\node[coordinate, inner sep=0pt] (my-in) at (-5,0) {};
```

保存后插入，Line/Arrow 工具靠近 `(my-in)` 就会吸附；移动时连线跟随。内置的 **「连接点（可见锚点）」**（`anchor-point`，`⊙`）就是一个可见小圆点 + 命名锚点 `anchor-point`，可直接拖到自定义图形端口或导线交汇处当作连接点使用，插入多份时名字自动变为 `anchor-point2` 等。

### 直接编辑工作区 JSON5

文件：`<workspace>/design_solution/figures/tikz/stencils.json5`（可由配置 `stencilCatalogPath` 改；`/root/prj/bch15_5-1215` 中已放了一份可删除的示例条目）。如果工作区还没有这个文件，插件会先显示随包自带的 `lib/stencils/starter.json5` 示例（与当前工作区的「示例：我的功能块」相同）；第一次添加/删除图元时，会把完整目录写回工作区文件。支持注释、尾逗号、单引号、不带引号的键；保存后点侧栏 `↻` 或重新打开窗口生效。

```json5
// 注释、尾逗号、单引号、不带引号的键都可以
{
  categories: { my: '我的图元', },
  stencils: [
    {
      id: 'my-example-block',        // 可省略；省略时自动分配 user-N
      name: '示例：我的功能块',
      category: 'my',                // basic/gates/mux/sequential/datapath 或新分类 id
      description: '左侧 D 输入、右侧 Q 输出；锚点 my-example-block-in / -out',
      glyph: 'BLK',                  // 可选：侧栏缩略标记
      // anchor: { x: 0, y: 0 },     // 可选：参考点（世界 pt），默认原点
      tikz: '\\draw[draw=black, fill=white, line width=0.85pt] (-10,-4.5) rectangle (10,4.5);\n\\node[coordinate, inner sep=0pt] (my-example-block-in) at (-10,0) {};\n\\node[coordinate, inner sep=0pt] (my-example-block-out) at (10,0) {};',
    },
  ],
}
```

字段：`name`（必填 ≤60 字符）、`tikz`（必填 ≤60 KB；可贴整段 `tikzpicture`/文档，只取图内语句；自动去掉 `\icpaperbackground[...]` 与哨兵；不可嵌套 `tikzpicture`/含 `\documentclass`）、`id`（可选，`[a-z0-9][a-z0-9_-]{0,47}`；与内置/已有 id 冲突自动改名；POST 显式指定已有用户 id 表示更新）、`category`（缺省 `custom`）、`description`（≤240）、`glyph`（≤6）、`anchor`（`{x,y}`，世界 pt，默认 `{0,0}`；从选区保存时自动记录选区中心）。

行为：`×` 删除只删用户图元（内置不可删；分类名保留）；JSON5 损坏时 GET 仍返回内置 + `corrupt:true`/`warnings`，POST/delete 返回 `422 catalog-invalid` 不覆盖文件；表单添加/删除会用规范化 JSON5 重写文件（保留条目与 `categories`，手写注释/排版会丢）。`tikz` 里可以含 `%` 注释与 `\node[coordinate…]` 锚点。

## 2. 内置图元清单（26 个）

| 分类 | id | 名称 | 说明 / 端口锚点 |
|---|---|---|---|
| basic | `block` | 通用功能块 | 20×9 圆角块 + `BLOCK`。`block-in` (-10,0) / `block-out` (10,0) |
| basic | `register` | 寄存器块 | 左 D/EN、右 Q + `REG`。`register-in` (-14,2.2) / `register-en` (-14,-2.2) / `register-out` (14,2.2) |
| basic | `d-register` | **D 方框（简单寄存器）** | 14×8 矩形 + `D` + 左右引脚。`d-register-in` (-11,0) / `d-register-out` (11,0) |
| basic | `port-in` | 输入端口 | 右尖五边形 `IN`。`port-in-conn` (5.75,0) / `port-in-back` (-5.75,0) |
| basic | `port-out` | 输出端口 | 右尖五边形 `OUT`。`port-out-conn` (-5.75,0) / `port-out-tip` (5.75,0) |
| basic | `tap` | 抽头点（带引线） | 实心点 + 向下 4 单位引线。`tap-join` (0,0) / `tap-out` (0,-4) |
| basic | `junction` | 连接点 / 结点 | 实心连接点（直径 1.6）。`junction-center` (0,0) |
| basic | `anchor-point` | **连接点（可见锚点）** | 可见小圆点 + 命名锚点 `anchor-point` (0,0)：给自定义图形/导线交汇处添加连接点 |
| gates | `and` | AND 与门 | `and-in1` (-5.5,2.5) / `and-in2` (-5.5,-2.5) / `and-out` (5,0) |
| gates | `or` | OR 或门 | `or-in1` (-4.2,2.5) / `or-in2` (-4.2,-2.5) / `or-out` (5.2,0) |
| gates | `xor` | XOR 异或门 | `xor-in1` (-5.4,2.5) / `xor-in2` (-5.4,-2.5) / `xor-out` (5.2,0) |
| gates | `inv` | INV 反相器 | `inv-in` (-5.5,0) / `inv-out` (6.6,0) |
| gates | `nand` | NAND 与非门 | `nand-in1` (-5.5,2.5) / `nand-in2` (-5.5,-2.5) / `nand-out` (7.1,0) |
| gates | `nor` | NOR 或非门 | `nor-in1` (-4.2,2.5) / `nor-in2` (-4.2,-2.5) / `nor-out` (7.3,0) |
| gates | `xnor` | XNOR 同或门 | `xnor-in1` (-5.4,2.5) / `xnor-in2` (-5.4,-2.5) / `xnor-out` (7.3,0) |
| mux | `mux2` | **MUX 2:1（二选一）** | 传统 `\lmux` 梯形。`mux2-in0` (-6,2.75) / `mux2-in1` (-6,-2.75) / `mux2-sel` (0,-5.5) / `mux2-out` (5,0) |
| mux | `mux2-compact` | **MUX 2:1 紧凑型** | 8×8 梯形 + 0/1/s。`mux2-compact-in0` (-4,2.2) / `mux2-compact-in1` (-4,-2.2) / `mux2-compact-sel` (0,-4) / `mux2-compact-out` (3.5,0) |
| mux | `mux4` | **MUX 4:1（四选一）** | 梯形 + 0–3、s1 s0。`mux4-in0` (-7,8.25) / `mux4-in1` (-7,2.75) / `mux4-in2` (-7,-2.75) / `mux4-in3` (-7,-8.25) / `mux4-sel1` (-1.5,-9.6) / `mux4-sel0` (1.5,-9.6) / `mux4-out` (6,0) |
| sequential | `dff` | DFF（D 触发器） | `dff-d` (-13,5.5) / `dff-clk` (-13,-1) / `dff-set` (0,16) / `dff-clr` (0,-16) / `dff-q` (13,3.4) / `dff-qn` (13,-3.4) |
| sequential | `dff-en` | DFF + EN（带使能触发器） | `dff-en-d` (-13,5.5) / `dff-en-clk` (-13,-1) / `dff-en-en` (-13,-6.5) / `dff-en-set` (0,16) / `dff-en-clr` (0,-16) / `dff-en-q` (13,3.4) / `dff-en-qn` (13,-3.4) |
| sequential | `d-latch` | D 锁存器（EN） | `d-latch-d` (-13,5.5) / `d-latch-en` (-13,-1) / `d-latch-q` (13,3.4) / `d-latch-qn` (13,-3.4) |
| datapath | `adder` | **加法器 / 异或（○ 内 +）** | 直径 10 mm 圆 + 加号（`\ldfgadd` 样式）。`adder-in1` (-4.33,2.5) / `adder-in2` (-4.33,-2.5) / `adder-out` (5,0) |
| datapath | `multiplier` | **乘法器 / 常数乘（○ 内 ×）** | 直径 10 mm 圆 + 叉号（`\ldfgmul` 样式）。`multiplier-in1` (-4.33,2.5) / `multiplier-in2` (-4.33,-2.5) / `multiplier-out` (5,0) |
| datapath | `buf` | BUF 缓冲器 | `buf-in` (-5.5,0) / `buf-out` (4.5,0) |
| datapath | `tri` | 三态缓冲器（TRI） | `tri-in` (-5.5,0) / `tri-out` (4.5,0) / `tri-en` (-1.8,-8.5) |
| datapath | `tg` | 传输门（TG） | `tg-in` (-7,0) / `tg-out` (7,0) / `tg-cb` (0,8.5) / `tg-c` (0,-8.5) |

所有端口地址为 `[x=1mm, y=1mm]` 图元局部坐标（原点在图元中心）。锚点名以图元 id 为前缀（`anchor-point` 直接用 id），因此不同图元之间不冲突；同一图元重复插入由编辑器自动重命名（`and-out` → `and-out2`，`and-in1` → `and-in3`）。

所有图元只用 `\draw` / `\fill` / `\node` + 内联选项（`draw=black, fill=white, line width=0.85pt`、`font=\scriptsize` 等），不依赖 `lineart.sty` / `icfig.sty` 样式，也不声明命名的可视节点（只有 `coordinate` 锚点节点），所以任意图件都能渲染、多次插入不重名、真实构建与编辑器外观一致（见上图）。

> 说明：`dff` / `dff-en` 沿用 `lineart.sty` 符号（含 SET/CLR 上下脚）；`mux2` / `mux4` 沿用 `\lmux` 与扩展梯形；`adder` / `multiplier` 沿用 `\ldfgadd` / `\ldfgmul` 的圆+符号；`d-register` 是用户要求的极简「方框里一个 D」。

## 3. Host API

所有路由先过 `connection.requestRejection` 认证栅栏；`root` 必须是已注册工作区（或 `extraRoots`）的规范路径。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/x-tikz-editor/api/stencils?root=<abs>` | 内置 + 工作区用户图元库 |
| POST | `/x-tikz-editor/api/stencils` | 新增/更新一个用户图元 |
| POST | `/x-tikz-editor/api/stencils/delete` | 删除一个用户图元 |

GET 响应含 `categories[]`（`{id,label,glyph,builtin}`）与 `stencils[]`（`{id,name,category,glyph,description,anchor,tikz,source,builtin,removable}`）、`catalogPath`、`exists`、`corrupt`、`warnings`。

POST `/api/stencils`：`{root, name, category?, categoryLabel?, description?, glyph?, tikz, id?, anchor?}`；响应 = GET 字段 + `added:{id,replaced}` + `stencil`。错误：`400 bad-stencil/bad-root`、`403 root-not-allowed`、`413 payload-too-large`、`422 catalog-invalid`。
POST `/api/stencils/delete`：`{root, id}`；响应 = GET 字段 + `removed:{id}`；不存在/内置 → `404 stencil-not-found`；损坏 → `422`。

配置：`stencilCatalogPath` 默认 `design_solution/figures/tikz/stencils.json5`（相对工作区根、`.json5`/`.json`；写时创建缺失目录/文件，拒绝符号链接、非普通文件、解析到工作区外的目录）。实现：`lib/stencils/catalog.mjs`（内置目录、JSON5 子集解析、校验/清洗/合并/序列化）+ `lib/core.mjs` 中新增的 `handleStencilsGet/Save/Delete` 与 3 条分发（未改 `handleBuild`/列表/保存/投影哨兵）。`package.json` 的 `files` 含 `lib/stencils`（含起始示例 `starter.json5`）和 `lib/styles`（随包的样式库回退副本）。

## 4. 编辑器侧改动与构建

源码在 `.scratch/team/editor-eval/repo`（`packages/app/src/ui/App.tsx` 的 `window.__TIKZ_EDITOR_APP_TEST_API__`）。补丁：`patches/stencil-insertion-test-api.patch`（相对 `.scratch/lead/App.current.tsx` 基线；应用后与当前 `App.tsx` 字节一致）。新增：

- `insertSnippetsAtViewCenter(snippets, { anchor?, group? })`：用现有 `readTikzViewCenter()` 取视图中心（世界 pt）；每段包 `\begin{scope}…\end{scope}`；`pasteStatements` 动作 `delta = viewCenter − anchor` → `applyEditAction` → dispatch `APPLY_EDIT_ACTION`（自动选中新 `scope`）。返回 `{ok, selectedSourceIds, grouped, delta}`。
- `getSelectedSourceInfo()`：`{ text, center, bounds, count }`——选区源码（按语句顺序，组为整段 scope）、包围盒中心与 `{minX,minY,maxX,maxY}`（世界 pt，组按子元素 span 求并集）、语句数；供「选区存为图元」计算锚点与自动 `sel-*` 连接点。

侧栏：`editor-dist/popout.{html,css,js}`（手写、不经 Vite）与 `client.js`。`popout.*` 不在 Vite 输出里，同步 dist 必须保留。

重建/同步（本次已执行；最终产物）：

```bash
cd /root/prj/bch15_5-1215/.scratch/team/editor-eval/repo/apps/web && npm run build
cd /root/prj/bch15_5-1215
sha256sum tools/dsh-tikz-editor/editor-dist/popout.* > /tmp/popout.sha
rm -rf tools/dsh-tikz-editor/editor-dist/assets tools/dsh-tikz-editor/editor-dist/docs tools/dsh-tikz-editor/editor-dist/index.html
cp -a .scratch/team/editor-eval/repo/apps/web/dist/. tools/dsh-tikz-editor/editor-dist/
sha256sum -c /tmp/popout.sha        # 三个 popout 文件必须 OK
```

最终 `editor-dist`：`index.html` → `index-DYy3Fs4Q.js`；主 chunk `assets/index-DvvO3AEL.js`（含 `insertSnippetsAtViewCenter`、`getSelectedSourceInfo`+bounds、`setWorkspaceLayout`、CJK fallback）。`popout.*` 手写文件哈希在同步前后校验不变。

## 5. 测试与证据

| 测试 | 命令 | 结果 |
|---|---|---|
| 图元库单元 + API（26 内置、锚点声明、JSON5、校验、清洗、增删、损坏、符号链接、认证栅栏、方法） | `node --test .scratch/team/stencils/stencils.test.mjs` | **13/13 通过** |
| 连接点 / 连线核心测试（26 图元锚点全部成为 `nodeAnchorTargets`；重复插入改名；连线跟随两组移动；`sel-*` 锚点跟随；`\node[coordinate]` 与普通节点 `.west` 混用） | `node --test .scratch/team/stencils/connectors.test.mjs` | **4/4 通过** |
| 客户端单测（针对 `tools/dsh-tikz-editor`） | `node --test .scratch/team/stencils/client-tools.test.mjs` | **5/5 通过** |
| DSH 面板图元页签渲染/搜索/禁用态/「存为图元」按钮 | `node .scratch/team/stencils/client-stencil-harness.mjs` | 通过 |
| 独立窗口端到端 A：插入 22 个初始图元、搜索、表单新增（新分类）、插入、选填锚点、删除、保存、真实构建 | `node .scratch/team/stencils/ui-full.mjs`（需复位 fixture） | 12/12 通过（task-4 前版本；逻辑仍由下方测试覆盖） |
| 独立窗口端到端 B：**原生 Arrow 工具吸附锚点**、画线、拖动图元组后连线跟随、保存/真实构建、再插入第二个 AND 自动改名 | `node .scratch/team/stencils/ui-connect.mjs` | **14/14 通过** |
| 独立窗口端到端 C：新内置图元（adder/multiplier/d-register/mux2-compact/anchor-point）、MUX 搜索、**「＋ 将选中内容存为图元」**（保留锚点 + 自动 `sel-*`）、插入保存的图元（重名改名）、删除、保存、真实构建 | `node .scratch/team/stencils/ui-select.mjs` | **15/15 通过** |
| 26 个内置图元真实 XeLaTeX→dvisvgm 总览 | `node .scratch/team/stencils/ui-gallery.mjs` | 构建成功，53 个 scope（26 图元 + 26 标签 + 探针），产出 `docs/stencils-gallery.png` |
| 原 `dsh-integration` 套件（对更新后插件的临时镜像） | `node --test test/*.test.mjs` | 31/31 通过（task-2 时） |

关键证据（`ui-connect.mjs` 日志）：

- hover 端口 → 锚点 overlay 出现（9 个 basic 吸附点，最近点距离 0.2 px）；
- Arrow 工具拖拽 → 源码精确生成 `\draw[->] (and-out) -- (or-in1);`（两个端点都写成命名锚点，而非数字坐标）；
- 拖动 AND 组 (+90,+30) px（吸附到网格后位移 +65,−23 pt）：连线源码不变；核心引擎求值：连线起点从 (149.23, 23) 移到 (214.23, 0) = 移动后的 `and-out`，终点仍为 `or-in1` (191.05, 30.11)；
- 再插入一个 AND：锚点变为 `and-in3 / and-in4 / and-out2`，原连线仍指向第一个 `and-out` 并继续跟随；
- 保存后真实 `build_fig.sh`（tectonic→dvisvgm→pdftoppm）成功，生成 596×301 预览（`docs/stencils-connectors.png`）。

`ui-select.mjs` 证据：26 内置（`adder`, `multiplier`, `d-register`, `mux2-compact`, `anchor-point` 等）+ 1 手工 JSON5；搜索 `MUX` → `mux2 / mux2-compact / mux4`（`3/27`）；点 5 个新图元 → 5 个 scope 且全部端口锚点在源码中；选中 adder 组后点 **「＋ 将选中内容存为图元」** → 表单打开、含 `adder-in1/out` 与 `sel-north/east/south/west`（显式 `pt` 坐标）、锚点提示、名称预填「我的选区图元」；保存 → 工作区 JSON5 含 `sel-north` 与锚点中心 `{x:-27,y:26}`；插入已存图元 → 出现 `(sel-north)` 且冲突的 `adder` 锚点改名为 `adder-out2/adder-in4`（7 个 scope）；删除后 JSON5 保留手工条目；保存 + 真实构建成功（379×263）。

**已知测试环境问题（不是图元库缺陷）**：测试浏览器是 Firefox 115（`/usr/bin/firefox`），其 `SVGElement.getScreenCTM()` 会忽略 HTML 祖先上的 CSS translate（最小复现：`transform:translate(60px,40px)` 的 div 内 SVG，`getBoundingClientRect` 正确而 `getScreenCTM` 少 60/40）。编辑器画布把 `translate(tx,ty)` 放在 world-stage 的 CSS 上，因此当画布平移量非零时，指针→世界坐标会偏移，表现为“锚点吸附到别的节点/新箭头落点偏移”。`ui-connect.mjs` 通过先 `setCanvasTransform({translateX:0, translateY:0, scale:…})`（此时 no translate，映射一致）并用插入锚点摆放图元来验证原生吸附；用户实际使用的 Firefox 140（`/opt/firefox-esr`）无法用 CDP 驱动（只开 WebDriver BiDi）未直接验证；若该版本仍存在同样问题，可在编辑器侧把指针映射改为 rect+viewBox 或无 translate 布局，属于后续修复。

复现 UI 测试（脚本假定 fixture 工作区、38893/9231；`ui-full` 会改 fixture 的 `stencil-demo.tex` 与 JSON5，重跑前恢复初始内容；`ui-select/ui-gallery/ui-connect` 同理需复位对应 `.tex`/输出）：

```bash
cd /root/prj/bch15_5-1215
node .scratch/team/stencils/serve.mjs --root "$PWD/.scratch/team/stencils/fixture" --port 38893 \
  --editor-dir "$PWD/tools/dsh-tikz-editor/editor-dist" --editor-path /editor/web/ \
  --build-script design_solution/figures/tikz/build_fig.sh &
/usr/bin/firefox --headless --no-remote --remote-debugging-port=9231 \
  --profile "$PWD/.scratch/team/stencils/ff-profile" about:blank &
node .scratch/team/stencils/ui-connect.mjs
node .scratch/team/stencils/ui-select.mjs
node .scratch/team/stencils/ui-gallery.mjs
```

## 6. 已知限制 / 后续

- Firefox 115 的 `getScreenCTM` 平移缺陷（见上）：平移后的画布上原生吸附可能偏移；测试用零平移规避，用户 Firefox 140 待实机确认，必要时做编辑器侧映射修复。
- 编辑器吸附按“最近节点包围盒”选节点：端口不要落在标题/大文字节点的包围盒内，否则会先吸附到大节点。
- 自动 `sel-north/east/south/west` 连接点用**显式 pt 坐标**（与选区世界包围盒对齐）；若把保存的图元插入到 `x/y` 比例不同的图件，几何会随图件缩放而 `sel-*` 不缩放（同项目 `[x=1mm,y=1mm]` 图件无此问题）。不勾选自动连接点即可避免。
- 选区存为图元的“锚点”是选区中心世界 pt；手绘自定义图元仍建议以原点为中心绘制或从选区保存。
- 侧栏缩略图是等宽字符标记而非矢量小图；不支持从侧栏拖到画布指定落点（点击 = 视图中心，再拖）。
- DSH 面板的图元页签：插入、搜索、刷新、**「＋ 将选中内容存为图元」**（`prompt` 取名，保存到「自定义图元」分类）；重命名/删除与完整表单在独立窗口或 JSON5。
- 自定义图元源码原样进入图件，保存不校验 LaTeX 语法；含未知宏/样式会在真实构建时报错。
- 图元尺寸按 `[x=1mm, y=1mm]` 图件设计；其它坐标约定的图件会随其 `x/y` 向量缩放。
