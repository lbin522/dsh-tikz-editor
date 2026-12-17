# 随包附带的 `tikz-figures` skill

`skill/tikz-figures/` 是生成/修改 TikZ 图件的技能包（`SKILL.md` + `assets/` +
`references/` + `scripts/`）。它不依赖 DSH 插件本身，采用通用的 Agent Skills 目录
格式（`SKILL.md`），因此 **DSH、Claude Code 以及其他能读取 Agent Skills 的 agent 都可以用**：

- **DSH**：复制到 `~/.dsh/skills/tikz-figures/` 或项目级 `.agents/skills/tikz-figures/`
  （也支持 `.dsh/skills/` 项目级）；DSH 会从这些目录自动发现 skill。
- **Claude Code**：复制到 `~/.claude/skills/tikz-figures/`（用户级）或项目的
  `.claude/skills/tikz-figures/`；参见 [Claude Code skills 文档](https://code.claude.com/docs/en/skills)。
- **其他 agent**：把 `skill/install.sh` 的目标设成该 agent 的 skills 根目录；不同
  agent 的默认目录不同，以其文档为准（不少 agent 也接受项目级 `.agents/skills/`）。

## 安装

仓库根目录下执行（`skill/install.sh` 会把整个 `tikz-figures/` 目录复制过去）：

```bash
sh skill/install.sh dsh            # -> ~/.dsh/skills/tikz-figures（可用 DSH_HOME 覆盖）
sh skill/install.sh claude         # -> ~/.claude/skills/tikz-figures
sh skill/install.sh project .      # -> ./.agents/skills/tikz-figures（项目级；DSH 等会扫描）
sh skill/install.sh .claude/skills # -> ./.claude/skills/tikz-figures（Claude Code 项目级）
sh skill/install.sh /path/to/skills  # 任意 agent 的 skills 根目录
```

默认不覆盖已有目录；需要覆盖时加 `--force`。安装后在 agent 里新开一轮会话/重新加载
skill 列表即可使用；DSH 会自动监视 skills 目录。

> 已经在使用 `tikz-figures` 的 DSH 环境可以跳过这一步；本包里的副本方便分享给
> 没有安装该 skill 的人。`lib/styles/` 与 `lib/stencils/` 是给 DSH 可视化编辑器用的
> 图元回退，和这里 skill 自带的 `assets/` 样式是同一套组件库的副本。

## 能做什么

- 内容优先的 TikZ/XeLaTeX 工作流：`src/<name>.tex` → Tectonic 编译 → dvisvgm SVG
  → 无障碍元数据/自检 → PNG 预览；
- 两套皮肤：`icfig.sty`（彩色架构/状态机）和 `lineart.sty`（黑白教科书线稿），以及
  `icblocks.sty`、`icpatterns.sty`、`icwire.sty` 组件层；
- 模板、配方、排版陷阱、环境搭建说明都在 `tikz-figures/references/` 与
  `tikz-figures/assets/template-*.tex`；
- 通过 `scripts/new-figure.sh` 在目标项目里初始化 `figures/tikz` 布局；
- 通过 `scripts/build.sh <name>` 生成 PDF/SVG/PNG。

**注意**：skill 是给 agent 读取并生成/修改 TikZ 源码用的；本仓库里的**可视化编辑器**
（DSH 侧栏/独立窗口的拖拽、连接线、图元库）是 DSH 插件，其他 agent 不能直接打开它。
如果希望非 DSH 用户也能用可视化编辑器，需要另加一个独立 HTTP 入口；当前包没有包含。
其他 agent 可以用这个 skill 来生成 TikZ，再用本仓库 `lib/styles/` 的样式库或在项目中
生成图件。

## 运行依赖

skill 的生成流程使用项目环境（与 DSH 插件「构建/真实预览」的依赖相同）：

- `sh`、Python 3（`postprocess_svg.py` 及构建脚本中的内嵌 Python 片段）；
- **Tectonic**（XeLaTeX 引擎，推荐）或可用的 `xelatex`；**dvisvgm**；可选 **pdftoppm**
  （poppler）用于 PNG；
- CJK 字体（`icfig.sty` 优先 Noto Sans CJK SC，缺失时回退到 TeX Live/Tectonic 自带的
  Fandol；环境变量 `NOTO_DIR` 可覆盖）；
- 可选：`diagram-design` skill 的 `self_check.py` 用于无障碍自检；找不到时
  `scripts/build.sh` 会打印警告并跳过该步，不影响生成 PDF/SVG/PNG。

`tikz-figures/references/environment.md` 有完整说明（含老 glibc 系统的 Tectonic 安装）。
默认工具路径是本机约定（`/opt/eda/...`），在别的机器上用环境变量覆盖：

```bash
TECTONIC=/path/to/tectonic \
DVISVGM=/path/to/dvisvgm \
PDFTOPPM=pdftoppm \
PY=python3 \
SELF_CHECK=/path/to/self_check.py \
sh build.sh <name>
```

`new-figure.sh` 生成的 `build.sh` 默认仍指向 `/opt/eda/...` 和 `diagram-design` 的自检
脚本；如果目标机器上路径不同，构建前用上述环境变量覆盖，或改生成后的 `build.sh`。

## 许可证

`tikz-figures/SKILL.md` 的 frontmatter 声明 `license: MIT`；仓库顶层 `LICENSE` 为
MIT（`Copyright (c) 2026 lbin522`）。随包副本保持原样；再分发前请确认对样式库和
skill 内容有分发权（见 `INSTALL.md` 的发布清单）。
