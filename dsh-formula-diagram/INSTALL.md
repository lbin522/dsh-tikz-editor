# 安装与运行依赖（`@local/formula-diagram`）

这是一个 **DSH Web 插件 bundle**，不是独立应用，也不是单独启动的服务。它把
「公式 → 信号流图」生成器挂到现有 DSH Web 的侧边面板与同一个 HTTP 服务上：

- **Host 半**（`index.js` + `lib/server.mjs`）在 `webServer` 上挂载
  `/x-formula-diagram/lib/*`（浏览器直接 import 的生成器模块）与
  `/x-formula-diagram/api/*`（工作区列表、编译保存）；
- **Client 半**（`client.js`）注册侧栏「更多」里的「公式成图」主面板，以及一个
  `shell.overlay` 全屏浮层（供 TikZ 编辑器「公式成图」按钮打开并「插入当前图」）。
- **TikZ 编辑器联动**（v0.2）：companion `dsh-tikz-editor/client.js`
  也做了轻量修改——增加「公式成图」按钮并在编辑器桥接就绪时暴露
  `window.__DSH_TIKZ_EDITOR_INSERT__`。如果你只安装公式成图、不更新 TikZ 编辑器，
  独立主面板功能仍然完整，只是没有插入当前图的联动。补丁见
  `integrations/tikz-editor/formula-integration.patch`，或安装随附的 companion
  `dsh-tikz-editor`（0.1.1，见 [integrations/tikz-editor/README.md](integrations/tikz-editor/README.md)）。

不需要额外端口、独立进程、数据库、CDN 或 npm 运行时依赖，也不需要
`npm install` / `pnpm install` / 打包步骤：`lib/`、`client.js` 都是仓库里的
原生 ESM / 纯 JS。编辑器预览在浏览器里直接生成 SVG；只有「构建真实预览」或
编译导出的 `.tex` 才需要 TeX 工具链。

## 1. 安装到 DSH 的 web profile

从 GitHub 分发（**单仓库两个插件**：TikZ 编辑器在仓库根，公式成图在
`dsh-formula-diagram/` 子目录）：

```bash
# 1) 取得代码
git clone https://github.com/lbin522/dsh-tikz-editor.git
cd dsh-tikz-editor

# 2) 安装 TikZ 编辑器（联动 companion，可选但插入按钮需要）
dsh plugin --profile web add "$PWD"

# 3) 安装公式成图（本插件，子目录）
dsh plugin --profile web add "$PWD/dsh-formula-diagram"
```

GitHub Releases 另附 `dsh-formula-diagram-0.2.0.tar.gz` 与
`dsh-tikz-editor-0.1.1.tar.gz`（同名 `.sha256`）；公式成图的 tarball 解压后对
`dsh-formula-diagram/` 目录执行 `dsh plugin ... add`。因为插件在子目录里，不能
用根级 `github:lbin522/dsh-tikz-editor#tag` 直接安装公式成图；用 clone 子目录或
release tarball。

也可以继续用 DSH 里的 Agent 工具：

```text
plugin_manager → action: install_bundle
                 target: /绝对路径/dsh-formula-diagram   （或上面的 git spec）
```

要点：

- 这是 DSH **bundle**：`package.json` 声明 `dsh.bundle.patch` 与 `dsh.client`，
  `cordis.patch.yml` 插入 id 为 `formula-diagram` 的行；包名
  `@local/formula-diagram`。
- **替换已安装版本**时先移除旧 bundle（`dsh plugin --profile web remove
  @local/formula-diagram`），再安装；新包在支持 HMR 的 profile 中会热加载，否则
  需要重启 DSH / 刷新页面。
- 安装后**刷新一次 DSH 页面**；侧栏「更多」菜单里出现「公式成图」。如果侧栏
  入口没出现，等几秒再刷新。会话状态不受影响。
- **升级到 v0.2**：公式成图 bundle 与 `@local/tikz-editor` 都是 link 安装；
  `client.js` 改动刷新页面即可；`lib/*.mjs`/`index.js` 改动需让 Host 重新载入
  （可用 `plugin_manager set_bundle` 关闭→开启，或重启 DSH）。本机已通过
  `set_bundle` 重载并核对 `application: applied`；`client-load`/Host 路由测试与
  独立测试均通过。
- 安装/升级需要写 DSH profile（`~/.dsh/profiles/...`），在受限沙箱里需要
  提权/审批；插件运行时不写 profile。

### 安装位置 / profile 记录

- 源码：本仓库（`dsh-formula-diagram`）。
- profile 依赖：`@local/formula-diagram` → 本仓库路径（link 安装；改动
  `client.js`/`lib` 后刷新即可，Host 代码变更通常需要重新安装或重启）。
- 联动所需：`@local/tikz-editor`（**本仓库根目录**，v0.1.1 起带公式成图按钮/插入桥）；
  也可以给旧 v0.1.0 打 `integrations/tikz-editor/` 的补丁。详见 §4.1 与
  `integrations/tikz-editor/README.md`。

## 2. 运行依赖

| 依赖 | 要求 / 说明 |
|---|---|
| **DSH Web** | 必须；本机测试版本 0.2.1-rc.3。插件注入 `webServer`、`connection`，并可选读取 `workspaceRegistry`（没有时仍可预览/下载，只是无法列出工作区保存）。 |
| **Node.js** | 由 DSH 自带/运行；本机测试 v24.22.1。Host 只用 Node 标准库（`node:fs/promises`、`node:path`、`node:url`、`node:http` 测试），无 npm 依赖。 |
| **浏览器** | 现代浏览器（ESM 动态 import、SVG、`navigator.clipboard` 可选）。DSH 自身要求较新的 JS 特性；Firefox 140 可用。 |
| **DSH 工作区** | 保存到工作区需要 DSH `workspaceRegistry` 里有项目、或给插件 `config.extraRoots` 配置允许的根目录。仅预览/下载不需要工作区。 |
| **TeX（可选）** | 只有编译导出的 `.tex` 时才需要。用你环境中的 Tectonic 或项目 `figures/tikz/build_fig.sh`；纯预览/保存 `.tex` 不需要。`@style reference` 的 standalone `.tex` 额外需要 LaTeX 的 `comicneue` 包（Tectonic 会按需下载进缓存；TeX Live 请确认已安装）；插入片段用内置字形路径，不需要该包。 |
| **Comic Neue 字体** | v0.2 已在插件内捆绑 `assets/fonts/ComicNeue-Bold.ttf`（OFL，Latin）用于 SVG 内嵌与插入片段；SVG 预览不依赖系统字体。浏览器的 `<img>` 需支持 SVG 内嵌 data-URI 字体（Firefox 已实测；不支持时会回退 Comic Neue/Comic Sans/系统 sans）。 |
| **TikZ 图编辑器** | 只有「插入当前图」联动需要 `@local/tikz-editor`（本机已安装）；独立公式成图面板不依赖它。TikZ 编辑器的「独立窗口」不支持该联动。 |
| **操作系统** | 在 Linux 上开发和测试；macOS 理论可用；Windows 未测试。 |

插件运行期间**不需要联网**：`clean` SVG 使用系统字体栈，`reference` SVG 内嵌
Comic Neue；没有 CDN、远程脚本或远程字体。`@style reference` 的 standalone TikZ
需要 `comicneue` TeX 包（Tectonic 首次使用需要能访问其 bundle 源或本地缓存）；
插入当前图的片段不依赖任何 TeX 包或外部字体。

## 3. 配置（可选）

`cordis.patch.yml` 的默认行不需要配置。需要时可在 profile 的
`cordis.patch.yml` 里覆盖该行的 `config`（覆盖会整体替换，至少保留想改的字段）：

```yaml
- id: formula-diagram
  name: '@local/formula-diagram'
  config:
    # 保存目录（相对选中的工作区根；不能是绝对路径/含 ..；默认如下）
    outputDir: design_solution/figures/formula
    # 单次保存的最大源码字节数（默认 512 KiB，范围 1 KiB..1 MiB）
    maxSourceBytes: 524288
    # 除已注册工作区外额外允许的根目录（绝对目录；默认空）
    extraRoots: []
```

没有 `Config` schema：字段是可选、宽松读取的；非法 `outputDir` 会回退到
`design_solution/figures/formula`。

## 4. 使用

1. 刷新 DSH 页面后，侧栏「更多」→「公式成图」。
2. 选择示例或直接输入表达式（语法见 `README.md` / `DESIGN.md`）。预览实时
   更新；错误时保留上一份有效图并提示诊断。
3. 点「保存到工作区」：写入选中工作区的
   `design_solution/figures/formula/<name>.tex` 与 `.svg`；若文件已存在会先
   询问是否覆盖。
4. 可用「复制 TikZ」「下载 SVG」「下载 TikZ」；保存的 `.tex` 是自包含的
   standalone 文档，可在现有的 **TikZ 图编辑器**里继续手工调整。
5. 命令行（agent/脚本）见 `README.md` 的 CLI 部分。

## 4.1 与 TikZ 编辑器联动（v0.2）

1. 刷新 DSH 页面，在侧栏打开 **TikZ 图编辑器**，打开一个目标 `.tex` 图件（主面板；
   「独立窗口」不支持插入联动）；
2. 点顶部 **公式成图** 按钮（仅在编辑器桥接就绪、已选图件时出现）；公式成图以全屏
   浮层打开，底下的图编辑器保持挂载；
3. 在浮层里编辑/生成，点顶部 **插入当前 TikZ 图**；片段插入当前视图中心并自动选中、
   标记未保存；按需在 TikZ 编辑器里点「保存到项目」；
4. 关闭浮层（按钮或 Esc）返回编辑器。若公式成图插件未启用，TikZ 编辑器会在错误条
   显示「公式成图插件未启用」；若当前图未打开/编辑器桥接未就绪，按钮不会出现。

约束：

- 插入片段坐标按目标 `[x=1mm,y=1mm]` 约定生成（以 (0,0) 为中心、y 向上）；目标
  图使用其它坐标比例时图形会随目标缩放。片段不加导言区/`\usepackage`，不改目标
  字体；`reference` 风格手写标签用路径，箭头用显式线条。
- 插入内容作为普通 TikZ 图元（`\draw`/`\node`/`\fill`）插入到当前图；`reference`
  风格手写标签不是可编辑文本节点，要改字请回公式成图重新生成。
- 该功能依赖两个全局接口：`window.__DSH_FORMULA_DIAGRAM_OPEN__`（浮层）与
  `window.__DSH_TIKZ_EDITOR_INSERT__`（编辑器插入桥）；它们只在对应插件/面板处于
  活动状态时存在，不跨页面/跨窗口。
- 安全：插入桥只接受字符串片段并调用编辑器现有的 `insertSnippetsAtViewCenter`；
  不执行任意脚本。浮层为同页受控 React 面板，不注入 HTML。

## 5. 权限与安全

- 每个请求先过 `connection.requestRejection`（浏览器会话认证 + Host/Origin
  fence），与 DSH 自带路由和 TikZ 图编辑器一致。
- 允许的根目录 = `workspaceRegistry` 注册的工作区 + `config.extraRoots`；
  根目录会 `realpath` 规范化。不在白名单里的根 → 403。
- 保存只能写 `<root>/<outputDir>/<name>.tex|.svg`：`outputDir` 只接受干净的
  相对路径；`name` 被压成单个基础名（去扩展名、非法字符→`-`、去掉首尾点/
  连字符、最长 80 字符）；写前校验根目录 containment。不会写工作区之外。
- 输出目录还必须解析到工作区内：若 `design_solution/figures/formula`（或路径上
  更深的已存在父目录）是符号链接并指向工作区外，保存以 HTTP 403
  `outside-root` 拒绝，不创建外部目录也不写文件；最终目录 realpath 再校验一次。
- 源码/JSON 请求体有大小上限；只接受 `Content-Type: application/json` 的
  POST；保存用临时文件 + rename（尽力而为的原子写）。保存的 `.tex` 包含
  源码注释与标题，注释中的 `%`/`\end{...}` 不会逃出注释。
- SVG/TikZ 渲染器对所有用户标签做 XML/LaTeX 转义。面板将生成的 SVG 作为
  `<img>` 的 data URL 展示，不使用 `innerHTML`/`dangerouslySetInnerHTML`
  插入用户输入；诊断和源码只作为 React 文本渲染。

## 6. 卸载 / 回滚

- 在 DSH 插件设置里禁用 **公式成图**，或
  `plugin_manager → set_bundle enabled=false target @local/formula-diagram`；
  刷新页面。也可以 `remove_bundle target @local/formula-diagram`，再删除这个
  目录。
- 禁用/卸载不会删除已保存的 `design_solution/figures/formula/*.tex|*.svg`，
  也不会修改工作区里的其它图件或 RTL。

## 7. 自测

在插件目录内：

```bash
node --test tests/parse.test.mjs tests/lower.test.mjs tests/layout.test.mjs \
            tests/e2e.test.mjs tests/server.test.mjs tests/client-load.test.mjs \
            tests/review-verifier.test.mjs tests/hand-paths.test.mjs
node cli.mjs --example root-solver --svg /tmp/root-solver.svg --tikz /tmp/root-solver.tex
node cli.mjs --list-examples
```

- 单元/集成测试只依赖 Node（≥20，使用 `node:test`、全局 `fetch`）；当前仓库为
  **767 tests / 767 pass**（parse 566、lower 94、layout 26、e2e 21、server 9、
  client 24、review 10、hand-paths 17）。`hand-paths.test.mjs` 的 3 个 Tectonic
  测试在无 Tectonic/`pdftoppm` 时优雅跳过（本机均执行）。
- 从 `dsh-formula-diagram-0.2.0.tar.gz` 解压的副本已做冒烟：`--version` 0.2.0、
  7 个示例、parse+lower+e2e+hand-paths 698/698 通过（不替代仓库内完整测试）。
- TikZ 编辑器联动 harness（不在仓库内）在
  `docs/evidence/tikz-integration/`：23/23、8/8 mutants killed；
  UI 浮层 headless 证据在 `docs/ui-harness-*.png`。独立 verifier 的复核记录见
  `docs/review-verifier.md` 的 v0.2 节（F1–F3 已在 Lead 收尾中修复）。
- `tests/layout.test.mjs` + `docs/engine-*.png` 是引擎级视觉产物；不是对 DSH
  面板的浏览器截图。面板的最终视觉验证需要 DSH 已连接页面；无浏览器控制时
  安装后只能验证 Host 路由、Client 注册与模块加载，须在交付说明里明确写
  未做项目（见 `README.md` 的验证状态）。
- 预览尺寸保护（`layout/too-large`）与单条延迟链上限 16 见 README §3.3/§7。
- 本仓库不包含 TeX 工具链；`tectonic` 不在 `node_modules`。

## 8. 目录

| 路径 | 作用 |
|---|---|
| `index.js` | Host 插件：注册 `/x-formula-diagram` 路由、认证 fence、工作区查找 |
| `lib/server.mjs` | 与 DSH 解耦的请求处理器（便于测试与复用） |
| `lib/core.mjs` | `parse → lower → layout → render` 编排；Client、Host、CLI 共用 |
| `lib/parse.mjs`、`lib/lower.mjs`、`lib/layout.mjs`、`lib/render-*.mjs` | 语法/语义/布局/SVG/TikZ |
| `lib/text.mjs` | 标签 markup、尺寸估算、XML 转义、命名 |
| `lib/errors.mjs` | `FormulaError` 与诊断 |
| `lib/examples.mjs` | 内置示例（UI 与 CLI 共用） |
| `client.js` | DSH Web Client 面板（纯 JS、无构建） |
| `cli.mjs` | 命令行（`formula-diagram` bin） |
| `locale/*.json`、`icon.svg` | 插件管理器的显示元数据与图标 |
| `README.md`、`DESIGN.md`、`INSTALL.md` | 使用、语言/接口约定、安装 |
| `docs/engine-*.png` | 引擎输出预览（真实 SVG 转 PNG；非 UI 截图） |
| `docs/ui-harness-*.png` | 无壳组件级 UI 预览（真实 client/core/主题 CSS，Host API mock；非 DSH 实机截图） |
| `docs/review-verifier.md` | 独立 verifier 复核记录（含 V1–V3 与修复说明；v0.2 复核见文末） |
| `assets/fonts/` | Comic Neue Bold Latin 子集 TTF + OFL 许可；`THIRD_PARTY_NOTICES.md` |
| `tests/hand-paths.test.mjs` | 手写字形路径/度量/单位转换/Tectonic 编译 |
| `tests/` | 单测、Host 路由测试、Client 加载测试、引擎端到端 |
