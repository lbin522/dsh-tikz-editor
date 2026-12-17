/**
 * Built-in examples shared by the Web panel and the CLI.
 * No dependencies; loaded by the Client through the Host's /lib/ route.
 */

export const DEFAULT_EXAMPLE_ID = 'root-solver'

export const EXAMPLES = [
  {
    id: 'root-solver',
    name: '参考图：根求解（手写体 + 自定义端口）',
    nameEn: 'Reference: root solver (hand style + custom ports)',
    hint: '与参考图同构：inv square、共享 inv(f2)、matrix mult 多输出、平方根、输出标签；参考手写体与左右端口更接近原图。',
    hintEn: 'Reference-shaped datapath: inv square, shared inv(f2), a multi-output matrix block, square root and labelled outputs; hand style and left/right input ports get closer to the original.',
    source: `# 参考图：根求解数据流（与用户参考图同构）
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
@label root2nd = "2^{nd} order\\nroot"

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
`,
  },
  {
    id: 'iir-feedback',
    name: 'IIR 反馈（DFF 环路）',
    nameEn: 'IIR feedback (DFF loop)',
    hint: 'y = x + a·y[n-1]：自动把 y[n-1] 变成 DFF，形成 Q → × → + → D 的反馈环。',
    hintEn: 'y = x + a·y[n-1]: the delayed tap becomes a DFF, closing the loop Q → × → + → D.',
    source: `# 一阶 IIR：y = x + a·y[n-1]
y = x + a * y[n-1]

@title "First-order IIR"
@inputs x, a
@outputs y
@label y = "y[n]"
`,
  },
  {
    id: 'fir-delay',
    name: 'FIR 延迟线（输入 DFF）',
    nameEn: 'FIR delay line (input DFFs)',
    hint: 'x[n]、x[n-1]、x[n-2] 自动生成输入 DFF 链；三个抽头加权求和。',
    hintEn: 'x[n], x[n-1], x[n-2] create an input DFF chain; the three taps are weighted and summed.',
    source: `# 3 抽头 FIR：y[n] = h0·x[n] + h1·x[n-1] + h2·x[n-2]
y = h0 * x + h1 * x[n-1] + h2 * x[n-2]

@title "3-tap FIR"
@inputs h0, x, h1, h2
@outputs y
@label y = "y[n]"
`,
  },
  {
    id: 'pipeline-register',
    name: '流水线寄存器',
    nameEn: 'Pipeline register',
    hint: 'q <= expr：寄存器 Q 是 q，RHS 是 D；前向流水线，无反馈。',
    hintEn: 'q <= expr: Q is q and the RHS drives D; a forward pipeline stage with no feedback.',
    source: `# 两级流水：先算乘加，再打一拍
s = x1 * h1 + x2 * h2
y <= s

@title "Registered MAC stage"
@inputs x1, h1, x2, h2
@outputs y
@label y = "y_q"
`,
  },
  {
    id: 'simple-expression',
    name: '基本表达式',
    nameEn: 'Basic expression',
    hint: '普通数学表达式：加减乘除、平方、共享子表达式；除法自动变成 inv 块 + 乘法。',
    hintEn: 'Plain math: add/subtract/multiply/divide, square and CSE; division becomes an inv block plus a multiply.',
    source: `# 基本表达式：自动识别 + − × ÷、平方与公共子表达式
y = (a + b) / c + d^2

@title "Basic expression"
@inputs a, b, c, d
@outputs y
`,
  },
  {
    id: 'explicit-dff',
    name: '显式 DFF',
    nameEn: 'Explicit DFF',
    hint: 'D(x) 是显式一周期延迟；这里用 D(x) 和 D(q) 造一个两拍链。',
    hintEn: 'D(x) is an explicit one-cycle delay; D(x) and D(q) form a two-stage delay chain.',
    source: `# 显式 DFF：D(x) = 一拍延迟，返回 Q
q = D(x)
r = D(q)
y = r * a

@title "Explicit DFF chain"
@inputs x, a
@outputs y
`,
  },
  {
    id: 'dff-controls',
    name: 'DFF 使能 / 复位 / 多比特',
    nameEn: 'DFF enable / reset / width',
    hint: 'q <= ... with en=..., rst=..., width=8：DFF 画出 EN、RST 引脚与 [7:0] 位宽；控制引脚名是标签，不画控制网络。',
    hintEn: 'q <= ... with en=..., rst=..., width=8: the DFF shows EN/RST pins and a [7:0] width; control names are pin labels, not routed nets.',
    source: `# 带使能、复位和 8 位位宽的 DFF；en / rst_n / i_clk 是引脚标签（不画控制网络）
s = x + a * q
q <= s with en = en, rst = rst_n, width = 8
y = q * b

@title "Enabled 8-bit register with reset"
@inputs x, a, b
@outputs y
@clock i_clk
`,
  },
]

export const EXAMPLE_BY_ID = Object.fromEntries(EXAMPLES.map(example => [example.id, example]))

/** Resolve an example by id, or the default. */
export function exampleById(id) {
  return EXAMPLE_BY_ID[id] ?? EXAMPLE_BY_ID[DEFAULT_EXAMPLE_ID] ?? EXAMPLES[0]
}
