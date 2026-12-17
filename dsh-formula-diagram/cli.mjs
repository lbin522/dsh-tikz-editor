#!/usr/bin/env node
/**
 * formula-diagram CLI — shared by agents and shell users.
 *
 *   node cli.mjs input.fd --svg out.svg --tikz out.tex
 *   node cli.mjs --example root-solver --svg out.svg --tikz out.tex
 *   node cli.mjs --example iir-feedback --out ./diagrams
 *   node cli.mjs input.fd --check          # validate; JSON metadata on stdout
 *   node cli.mjs --list-examples
 *   node cli.mjs --check-stdin             # read source from stdin
 *
 * Exit codes: 0 success, 1 user/source error, 2 usage or internal error.
 * SVG/TikZ are written as UTF-8. `--svg -` writes the SVG to stdout.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { renderSource, VERSION } from './lib/core.mjs'
import { DEFAULT_EXAMPLE_ID, EXAMPLES, exampleById } from './lib/examples.mjs'
import { slugify } from './lib/text.mjs'

const HELP = `formula-diagram ${VERSION} — math/dataflow expressions → SVG / TikZ

Usage:
  formula-diagram <input.fd> [options]
  formula-diagram --example <id> [options]
  formula-diagram --list-examples
  formula-diagram --check-stdin

Options:
  --example <id>     Use a built-in example instead of a file.
  --svg <path>       Write SVG ('-' for stdout).
  --tikz <path>      Write standalone TikZ.
  --out <dir>        Write <dir>/<name>.svg and <dir>/<name>.tex.
  --name <name>      Base name used with --out (default: input/example name).
  --check            Validate only; print JSON metadata + diagnostics to stdout.
  --json             Alias for --check (no file output unless --svg/--tikz given).
  --list-examples    Print the built-in examples.
  --version          Print the engine version.
  -h, --help         This help.

Input language:
  y = x + a*y[n-1]          combinational + auto DFF for the delayed tap
  q <= x + a*q              register: q is the DFF Q output, RHS is D
  (u, v, tr) = matrix_mult(t)   multi-output block (tuple destructuring)
  y = D(x)                  explicit one-cycle DFF
  f0/f1/f2, inv_square(x), sqrt(x), square(x), inv(x), x^2, x/ y
  @inputs a, b   @outputs y, tr   @label y = "y[n]"   @title "..."

Docs: README.md and DESIGN.md next to this file.`

function out(line) {
  process.stdout.write(`${line}\n`)
}

function err(line) {
  process.stderr.write(`${line}\n`)
}

function parseArgs(argv) {
  const options = {
    input: '',
    example: '',
    svg: '',
    tikz: '',
    outDir: '',
    name: '',
    check: false,
    json: false,
    listExamples: false,
    stdin: false,
    help: false,
    version: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--example') {
      options.example = argv[++i] ?? ''
      if (options.example === '') throw new Error('--example needs an id (try --list-examples)')
    } else if (arg.startsWith('--example=')) {
      options.example = arg.slice('--example='.length)
    } else if (arg === '--svg') {
      options.svg = argv[++i] ?? ''
      if (options.svg === '') throw new Error('--svg needs a path (or -)')
    } else if (arg.startsWith('--svg=')) {
      options.svg = arg.slice('--svg='.length)
    } else if (arg === '--tikz') {
      options.tikz = argv[++i] ?? ''
      if (options.tikz === '') throw new Error('--tikz needs a path')
    } else if (arg.startsWith('--tikz=')) {
      options.tikz = arg.slice('--tikz='.length)
    } else if (arg === '--out') {
      options.outDir = argv[++i] ?? ''
      if (options.outDir === '') throw new Error('--out needs a directory')
    } else if (arg.startsWith('--out=')) {
      options.outDir = arg.slice('--out='.length)
    } else if (arg === '--name') {
      options.name = argv[++i] ?? ''
    } else if (arg.startsWith('--name=')) {
      options.name = arg.slice('--name='.length)
    } else if (arg === '--check') {
      options.check = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--check-stdin') {
      options.stdin = true
      options.check = true
    } else if (arg === '--list-examples') {
      options.listExamples = true
    } else if (arg === '--version') {
      options.version = true
    } else if (arg === '-h' || arg === '--help') {
      options.help = true
    } else if (arg === '--') {
      const rest = argv.slice(i + 1)
      if (rest.length > 1) throw new Error('only one input file is supported')
      if (rest.length === 1) options.input = rest[0]
      break
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new Error(`unknown option: ${arg}`)
    } else if (options.input === '') {
      options.input = arg
    } else {
      throw new Error(`unexpected argument: ${arg}`)
    }
  }
  return options
}

function printDiagnostics(diagnostics) {
  for (const item of diagnostics ?? []) {
    const where = typeof item.line === 'number'
      ? `line ${item.line}${typeof item.column === 'number' ? `:${item.column}` : ''}`
      : ''
    const tag = item.severity === 'warning' ? 'warning' : 'error'
    err(`${tag}${where === '' ? '' : ` ${where}`}: ${item.message} [${item.code}]`)
  }
}

async function main(argv) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    err(`formula-diagram: ${error.message}`)
    err('Try --help.')
    return 2
  }
  if (options.version) {
    out(VERSION)
    return 0
  }
  if (options.listExamples) {
    for (const example of EXAMPLES) out(`${example.id}\t${example.name} / ${example.nameEn}`)
    out(`Default: ${DEFAULT_EXAMPLE_ID}`)
    return 0
  }
  if (options.help || argv.length === 0) {
    out(HELP)
    return options.help ? 0 : 2
  }
  if (options.input !== '' && options.example !== '') {
    err('formula-diagram: choose either an input file or --example, not both')
    return 2
  }
  if (options.input === '' && options.example === '' && !options.stdin && !options.check) {
    err('formula-diagram: no input (file, --example, or --check-stdin)')
    err('Try --help.')
    return 2
  }
  if (options.stdin && (options.input !== '' || options.example !== '')) {
    err('formula-diagram: --check-stdin cannot be combined with an input file or --example')
    return 2
  }
  if (options.svg === '-' && (options.tikz === '-' || options.outDir !== '')) {
    err('formula-diagram: --svg - cannot be combined with --tikz - or --out')
    return 2
  }

  let source
  let baseName = options.name
  try {
    if (options.stdin) {
      source = await new Promise((resolvePromise, reject) => {
        const chunks = []
        process.stdin.setEncoding('utf8')
        process.stdin.on('data', chunk => chunks.push(chunk))
        process.stdin.on('end', () => resolvePromise(chunks.join('')))
        process.stdin.on('error', reject)
      })
      if (baseName === '') baseName = 'formula-diagram'
    } else if (options.example !== '') {
      const example = exampleById(options.example)
      if (example.id !== options.example) {
        err(`formula-diagram: unknown example "${options.example}" (try --list-examples)`)
        return 2
      }
      source = example.source
      if (baseName === '') baseName = example.id
    } else {
      source = await readFile(options.input, 'utf8')
      if (baseName === '') baseName = basename(options.input, extname(options.input))
    }
  } catch (error) {
    err(`formula-diagram: cannot read input: ${error.message}`)
    return 2
  }

  const wantsSvg = options.svg !== ''
  const wantsTikz = options.tikz !== ''
  const wantsOut = options.outDir !== ''
  const wantsCheck = options.check || options.json
  if (!wantsSvg && !wantsTikz && !wantsOut && !wantsCheck) {
    err('formula-diagram: nothing to do (use --svg, --tikz, --out, or --check)')
    return 2
  }

  const result = renderSource(source, { format: 'both' })
  printDiagnostics(result.diagnostics)
  if (!result.ok) return 1

  if (wantsCheck) {
    const payload = JSON.stringify({
      ok: true,
      meta: result.meta,
      diagnostics: result.diagnostics ?? [],
    }, null, 2)
    // Keep stdout pure SVG when the caller asked for `--svg -`; metadata goes
    // to stderr in that case so a pipeline never receives JSON before the SVG.
    if (options.svg === '-') err(payload)
    else out(payload)
  }

  try {
    if (wantsOut) {
      const dir = resolve(options.outDir)
      await mkdir(dir, { recursive: true })
      const stem = slugify(baseName)
      const svgPath = join(dir, `${stem}.svg`)
      const texPath = join(dir, `${stem}.tex`)
      await writeFile(svgPath, result.svg, 'utf8')
      await writeFile(texPath, result.tikz, 'utf8')
      if (!wantsSvg) err(`wrote ${svgPath}`)
      if (!wantsTikz) err(`wrote ${texPath}`)
    }
    if (wantsSvg) {
      if (options.svg === '-') {
        process.stdout.write(result.svg)
      } else {
        const target = resolve(options.svg)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, result.svg, 'utf8')
        err(`wrote ${target}`)
      }
    }
    if (wantsTikz) {
      const target = resolve(options.tikz)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, result.tikz, 'utf8')
      err(`wrote ${target}`)
    }
  } catch (error) {
    err(`formula-diagram: cannot write output: ${error.message}`)
    return 2
  }
  return 0
}

main(process.argv.slice(2)).then(code => {
  process.exitCode = code
}).catch(error => {
  err(`formula-diagram: internal error: ${error?.stack ?? error}`)
  process.exitCode = 2
})
