# 安装与运行依赖（Git 分发版）

这是 **DSH Web 的本地插件**（`@local/tikz-editor`），不是独立桌面应用，也不是一个单独启动的服务。它把 TikZ Editor 嵌入 DSH Web 的侧栏/主面板，并通过 DSH 的 `webServer`、`connection` 等 Host 服务访问工作区、保存和构建。

最适合的使用前提：**你（或使用者）已经在跑 DSH Web，并且有包含 `.tex` 图件的工作区**。DSH、Node 和编辑器本身不需要额外 npm 安装或构建；仓库里已经带了构建好的 `editor-dist/`。

另外，仓库里的 **`skill/tikz-figures/` 是一个独立的 Agent Skill**（`SKILL.md` + 样式/模板/脚本），可以单独安装给 DSH、Claude Code 或其他支持 Agent Skills 的 agent 使用，**不需要 DSH**；可视化编辑器本身仍然只作为 DSH 插件运行。详见下文「给其他 agent 使用」。

## 1. 最快安装

```bash
# 1) 获取代码（也可以直接 clone 到任意持久目录）
git clone <repo-url> dsh-tikz-editor
cd dsh-tikz-editor

# 2) 用 DSH 的插件命令安装到 web profile（profile 名按需替换）
dsh plugin --profile web add "$PWD"

# 或直接从 GitHub 安装并锁定提交（推荐发布后这样写）
dsh plugin --profile web add "github:<owner>/<repo>#<commit>"
```

也可以继续用 DSH 里的 Agent 工具：

```text
plugin_manager → action: install_bundle
                 target: /绝对路径/dsh-tikz-editor   （或上面固定的 git spec）
```

要点：

- **不需要 `npm install` / `pnpm install` / 构建编辑器**。`editor-dist/` 是预构建产物；插件没有 npm 运行时依赖，也没有 install/prepare 脚本，因此不需要 `allowBuilds` 之类的构建授权。
- 这是 DSH 的 **bundle**：`package.json` 声明 `dsh.bundle` / `dsh.client`，`cordis.patch.yml` 插入行 `tikz-editor`，包名 `@local/tikz-editor`。
- **替换已安装版本**时，先移除旧 bundle（`dsh plugin --profile web remove @local/tikz-editor`，或 `plugin_manager → remove_bundle`），再安装；新装包在支持 HMR 的 profile 中会热加载。
- 安装后**刷新一次 DSH 页面（F5）**；如果侧栏入口没出现，等几秒再刷新。会话状态不受影响。
- 如果 `dsh` 不在 PATH，用你平时启动 DSH 的命令/路径，或直接在 DSH 里用 `plugin_manager`。
- 如果使用者不是通过 DSH，而是想要独立的浏览器编辑器：本仓库未打包独立 HTTP 服务器，不能直接双击运行；需要额外封装（见 `README.md` 的背景说明）。

## 2. 运行依赖（查看 / 编辑 / 保存 / 图元库）

| 依赖 | 要求 / 说明 |
|---|---|
| **DSH Web** | 必须有；本机测试版本 **0.2.1-rc.3**（`dsh` CLI 同版本）。插件注入 `webServer`、`connection`，可选 `workspaceRegistry`、`subprocess`。 |
| **Node.js** | 由 DSH 自带/运行；本机测试 **v24.22.1**。插件只使用 Node 内置模块，无 npm 运行时依赖。 |
| **Python** | **3.9+**（按 3.9 编写；本机在 3.9.18 的 DSH 服务下验证，另在 3.14.10 下检查过语法/单测）。只用标准库，不需要 `pip install`。`pythonPath` 默认 `python3`，可用配置改成绝对路径。 |
| **现代浏览器** | 打开 DSH Web 用；DSH 自身要求较新的 JS 特性（如 `Intl.Segmenter`，Firefox 140 可用）。弹出「独立窗口」需要允许该站点弹窗。 |
| **DSH 工作区** | 至少一个被 DSH 注册的工作区，里面有含 `tikzpicture` 的 `.tex` 文件。 |
| **图件样式** | 图件依赖的 `.sty`（`icfig`、`lineart`、`icblocks`、`icpatterns` 等）优先从图件同目录、项目的 `figures/tikz/src`/`figures/tikz/style`、`design_solution/figures/tikz/...` 或 `~/.dsh/skills/tikz-figures/assets` 查找；**插件已随包附带一份回退副本**（`lib/styles/`：`icfig`、`icblocks`、`icpatterns`、`icwire`、`lineart`、`bchfig`），所以没有项目样式/技能时编辑器仍能投影这类图件。真实构建不读取这份回退副本，仍使用项目自己的 `.sty`（或把 `lib/styles/*.sty` 复制到项目样式目录）。 |
| **操作系统** | 在 Linux 上开发和完整测试；构建脚本通过 `/bin/sh` 执行。macOS 理论上可用，Windows 未测试。 |

运行期间**不需要联网**：没有 CDN、没有远程字体/资源；编辑器 JS/WASM/字体都在 `editor-dist/` 里（约 40 MB）。

### 随包附带的图元 / 样式库 / skill

- **26 个内置图元**（含连接点/锚点）：block、register、d-register、port-in/out、tap、junction、anchor-point、and/or/xor/inv/nand/nor/xnor、mux2/mux2-compact/mux4、dff/dff-en/d-latch、adder、multiplier、buf、tri、tg。
- **自定义图元起始库**：`lib/stencils/starter.json5`（等同于当前工作区的示例「我的功能块」）。当工作区还没有 `design_solution/figures/tikz/stencils.json5` 时，图元库会自动显示它；第一次添加/删除图元时会把它落到工作区文件。已有工作区文件时以工作区文件为准。
- **图元样式库回退副本**：`lib/styles/`（6 个 `.sty`，见上表）。仅用于编辑器投影，不写入项目，也不自动加入真实构建路径。
- **`tikz-figures` skill**：`skill/tikz-figures/`，包含 `SKILL.md`、5 个样式库、5 个模板、`references/`（设计系统/环境/陷阱/配方/连线）和 `scripts/`（初始化项目、构建、SVG 后处理、环境检查）。`skill/README.md` 有详细说明，`skill/install.sh` 可安装到指定的 skills 目录。skill 自带 MIT 声明（`SKILL.md` frontmatter）。
- **不包含**：TeX 工具链、项目构建脚本（`build_fig.sh`/`build.sh`）、`diagram-design` 的 `self_check.py`（skill 找不到时会跳过无障碍自检并提示）、工作区里后来新增的自定义图元、自动化测试。真实构建前请把需要的 `.sty` 放进项目样式目录，并保证项目构建脚本/工具链存在。

### 给其他 agent 使用（skill）

`skill/tikz-figures/` 使用通用 Agent Skills 目录格式，不依赖 DSH 插件；在仓库根目录：

```bash
sh skill/install.sh dsh              # -> ~/.dsh/skills/tikz-figures（或 DSH_HOME）
sh skill/install.sh claude           # -> ~/.claude/skills/tikz-figures（Claude Code 用户级）
sh skill/install.sh project .        # -> ./.agents/skills/tikz-figures（项目级；DSH 等会扫描）
sh skill/install.sh .claude/skills   # 直接指定任意 skills 根目录
```

- **DSH**：自动发现 `~/.dsh/skills/<name>`、项目 `.agents/skills/<name>`（以及 `.dsh/skills/<name>`）；安装后新开一轮会话即可。
- **Claude Code**：用户级 `~/.claude/skills/tikz-figures/`，或项目级 `.claude/skills/tikz-figures/`；见 [Claude Code skills 文档](https://code.claude.com/docs/en/skills)。
- **其他 agent**：把 `skill/install.sh` 的目标设成该 agent 的 skills 根目录（不同 agent 默认路径不同，以各自文档为准；很多 agent 也读取项目级 `.agents/skills/`）。
- skill 生成图件依赖 Tectonic（XeLaTeX）、dvisvgm、可选 pdftoppm、Python、CJK 字体；完整要求和老 glibc 环境搭建见 `skill/tikz-figures/references/environment.md`。默认工具路径是 `/opt/eda/...`，其他机器可用 `TECTONIC`、`DVISVGM`、`PDFTOPPM`、`PY`、`SELF_CHECK` 等环境变量覆盖。skill 的 `scripts/build.sh` 找不到 `diagram-design` 自检脚本时会跳过自检，不影响 PDF/SVG/PNG 生成。
- 可视化编辑器（侧栏/独立窗口、拖拽、连接线、图元库）**不随 skill 提供给非 DSH agent**；它是 DSH 插件。其他 agent 可以用 skill 生成/修改 TikZ 源码。

## 3. 「构建 / 真实预览」的额外依赖（可选）

`保存到项目` 只写回 `.tex`，不需要 TeX 工具链。点击 **构建 / 真实预览** 时，Host 才会运行项目里的构建脚本：

- 构建脚本的查找顺序：先看配置 `buildScript`（默认 `design_solution/figures/tikz/build_fig.sh`）；如果不存在，会从图件目录向上找 `build_fig.sh`（接受源文件路径）或 `build.sh`（接受图件名，源文件在 `src/`），也支持常见的 `design_solution/figures/tikz/` 布局；都找不到则返回 `build-script-missing`。
- 构建脚本本身及其工具不在本仓库里。本机验证过的典型工具链：
  - **Tectonic 0.17.0**（XeLaTeX）
  - **dvisvgm 3.6**
  - **pdftoppm 0.26.5**（poppler）
  - 构建脚本里另外用到的 Python（某些项目用 3.14）和可选 `self_check.py`
- 真实构建需要 CJK 字体；具体取决于项目/模板。
- 输出位置：插件自动在图件目录、`preview/`、脚本目录的 `build/` 下查找新生成的 `<name>.svg`/`<name>.png`。找不到构建脚本时，编辑/保存不受影响，只是不能构建预览。
- 安全提醒：构建会执行工作区中的构建脚本，且脚本被插件自动识别；只在你信任的工作区使用。

## 4. 图件约定

- 编辑器只接受 `.tex` 中的第一个 `\begin{tikzpicture}...\end{tikzpicture}`；保存只回写这个环境，导言区和 `\usepackage` 保持原样。
- 当前 `tikz-figures` 技能约定是 `\documentclass[border=0pt]{standalone}`、`x=1mm,y=1mm`；投影/宏展开针对这些约定。普通 `standalone`/`tikz` 文档也可以编辑，只是没有技能组件的特殊保障。
- 一个不依赖技能样式的快速验证文件（放到任意 DSH 工作区即可）：

```tex
\documentclass[border=0pt]{standalone}
\usepackage{tikz}
\begin{document}
\begin{tikzpicture}[x=1mm,y=1mm]
  \node[draw] (a) at (0,0) {A};
  \node[draw] (b) at (30,0) {B};
  \draw[->] (a) -- (b);
\end{tikzpicture}
\end{document}
```

打开后应能选中/拖动图形，用 Line/Arrow 工具连接锚点；没有构建脚本时「构建」不可用，但「保存到项目」正常。

## 5. 配置项

Profile 的 `cordis.patch.yml` 可以覆盖 `tikz-editor` 行的 `config`（覆盖会替换整个 `config`，请复制所有要保留的字段）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `editorPath` | `/editor/web/` | 编辑器静态挂载路径；必须与 `editor-dist` 的 Vite base 一致。 |
| `editorDir` | `./editor-dist` | 编辑器构建目录；相对插件目录或绝对路径。 |
| `buildScript` | `design_solution/figures/tikz/build_fig.sh` | 首选构建脚本；缺失时自动探测 `build_fig.sh`/`build.sh`。 |
| `buildTimeoutMs` | `120000` | 构建超时。 |
| `pythonPath` | `python3` | 投影脚本的 Python；需要 3.9+。 |
| `stencilCatalogPath` | `design_solution/figures/tikz/stencils.json5` | 用户自定义图元文件（JSON5）；可由图元库表单写入。 |
| `extraRoots` | `[]` | 除 DSH 注册工作区外的额外允许根目录。 |

其余字段（文件大小/扩展名/跳过目录等）在 `lib/core.mjs` 中统一处理；默认会跳过 `build`、`preview`、`.scratch`、`history`、`project_mgmt` 等目录。

## 6. 发布到 Git 前的清单

这个目录可以直接作为 Git 仓库内容（`README.md`、`lib/`、`skill/`、`editor-dist/`、`docs/`、`patches/` 都要提交）：

1. **许可证**：仓库已有顶层 `LICENSE`（MIT，`Copyright (c) 2026 lbin522`，与 GitHub 仓库的初始 LICENSE 一致）；`skill/tikz-figures/SKILL.md` 的 frontmatter 也声明 `license: MIT`。`package.json` 已标注 `"license": "MIT"`。公开再分发前请确认你有权分发随包的样式库和 skill（它们来自本机 `tikz-figures` 技能/项目）。
2. **包名**：当前是 `@local/tikz-editor`。公开发布建议改成唯一名字（例如 `@<你的 GitHub 用户>/tikz-editor`），需要同时改 `package.json` 的 `name` 和 `cordis.patch.yml` 里的 `name`；如果本机已经安装过，改名后先用 `remove_bundle` 再重新安装。
3. **`private`**：当前 `package.json` 里是 `"private": true`（不打算发布到 npm 没问题，Git 安装也不受影响）；如果以后要 `npm publish`，需要去掉/改为 false。
4. **DSH 版本声明**：本机构建/测试的是 DSH `0.2.1-rc.3`；仓库没有声明 `engines.dsh`，因此不会阻止其他版本安装。如要明确兼容范围，可加 `"engines": { "dsh": ">=0.2.1-rc.3 <0.3.0" }`（按你们的发布策略决定）。
5. **Git 内容**：不要提交 `node_modules/`、`__pycache__/`、`*.pyc`、`.scratch/`、cookie/会话/凭据；`.gitignore` 已覆盖前几项。`skill/tikz-figures/` 与 `editor-dist/` 是使用必需的，**不要忽略**（`editor-dist/` 约 40 MB，最大单文件约 6 MB，GitHub 普通仓库可以直接放）。开发/自动化测试不在本包内（在开发工作区的 `.scratch/team/...`），如要随库发布测试需另行整理路径；这次打包已排除 skill 目录里的编辑器交换文件（`.SKILL.md.swp`）。
6. **固定提交安装**：给别人用 `github:<owner>/<repo>#<commit>` 或 clone 后再 `dsh plugin add ./dsh-tikz-editor`；这样后续 push 不会悄悄改变别人机器上运行的代码。
7. **备份/发布包**：可以从仓库根目录打 tar 包（或 `git archive`）；打包前排除 `.git`（如果已初始化）。本机已准备一份备份，见最终说明里的路径与 SHA-256。

一个基础 Git 流程（本机安装过的话无需重复安装；仅首次发布时执行）：

```bash
cd dsh-tikz-editor
git init -b main
git add .
git commit -m "Initial commit: DSH TikZ Editor plugin"
git remote add origin <your-repo-url>
git push -u origin main
```

## 7. 本机验证记录（供参考）

- DSH `0.2.1-rc.3`；Node `v24.22.1`；Python `3.9.18`（DSH 服务）及 `3.14.10`；Tectonic `0.17.0`；dvisvgm `3.6`；pdftoppm `0.26.5`。
- 当前 10 张图全部 0 parse / 0 semantic；`rm0481_i3c_v2` 5 张、旧 `bch15_5-1214` 19 张均解析通过（旧 `loc` 两张各 2 条纸底语义提示）。
- 随包样式回退：在 `HOME` 指向没有 `tikz-figures` 技能的临时目录时，`\usepackage{icfig}` + `lineart` 的测试图仍能由 `lib/styles/` 成功投影（0 parse / 0 semantic）。
- 随包起始图元：工作区无 `stencils.json5` 时，`GET /api/stencils` 自动返回 `starter.json5` 的示例条目；第一次添加后目录物化到工作区；单测 13/13 通过。
- 随包 skill：从 `skill/tikz-figures/scripts/new-figure.sh` 初始化临时项目，复制 `_template-arch.tex` 为 `demo.tex` 后运行 `build.sh demo`，成功生成 PDF/SVG/PNG 并通过无障碍自检；`skill/install.sh` 能安装到指定 skills 目录。skill 的 `.SKILL.md.swp` 已排除。
- 连接点/连接线 UI 测试 14/14；选区存图元 15/15；真实 XeLaTeX 构建通过。
- 已知测试环境注意：无头 Firefox 115 在画布平移非零时有 `getScreenCTM()` 指针偏移；连接线 UI 测试是在画布 translate=0 下验证的。宿主浏览器（Firefox 140）没有被自动化驱动验证；如实际平移后吸附错位，需要在编辑器侧修指针映射。详见 `README.md` 的限制说明。
