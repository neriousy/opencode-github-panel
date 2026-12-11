// Runs the installed OpenCode (Rune) app headless and photographable: it launches a private
// instance through OpenCode Drive's simulation endpoint (OPENCODE_DRIVE), with every folder under
// a scratch RUNE_DIRS_ROOT and a --plugin-dir of your choice, then types, presses chords, clicks
// elements by their visible text, and writes a PNG plus the UI element tree.
//
// Nothing of the running app is touched: the run gets its own drive instance, its own data dirs
// and its own process. The user's profile at ~/Library/Application Support/rune-opencode is never
// read or written (RUNE_DIRS_ROOT moves it), and the running opencode-desktop is never signalled.
//
// Usage:
//   bun scripts/rune-shot.ts --plugin rune --dir /path/to/project \
//     --keys "cmd+shift+g" --wait 2 --out /tmp/shot
//
// By default it opens the first session from the command palette, because plugin panels open in a
// session, not in the initial new-session draft. Pass --no-session to stay on the draft.
//
// --keys sends hardware chords to the window (a plugin command's bind fires when the plugin is
// loaded and a session is open). --command is the more predictable way to run a plugin command:
// it types the command's title into the palette and clicks that row.
//
// Options:
//   --plugin, --plugin-dir <path>  Plugin folder (with plugin.toml) or a folder of plugin folders.
//                                  Repeatable. Defaults to <repo>/rune when it has a plugin.toml.
//   --dir <path>                   Project directory to open (default: current directory).
//   --server <url>                 OpenCode server (default: `opencode service status`).
//   --password <password>          Server basic-auth password (default: OPENCODE_SERVER_PASSWORD,
//                                  else the OpenCode service password when using the service URL).
//   --session <text|first|none>    Session to open through the palette (default: first).
//   --out <dir>                    Output directory (default: <tmp>/rune-shot/<timestamp>).
//   --root <dir>                   Scratch root for RUNE_DIRS_ROOT and the drive manifest.
//   --viewport <WxH>               Viewport in points (default: 1280x800).
//   --scale <n>                    Device pixels per point (default: 2).
//   --theme dark|light             System appearance (default: dark).
//   --timeout <seconds>            Startup and wait budget (default: 30).
//   --binary <path>                Rune executable (default: /Applications/OpenCode (Rune).app).
//   --keys <chord[,chord]>         Press a chord: cmd+shift+g, enter, escape, ctrl+alt+r, ...
//   --command <text>               Open the command palette, type text, run the matching command.
//   --click <text>                 Click the first snapshot node whose label matches text.
//   --type <text>                  Type text into the focused editor.
//   --wait <seconds>               Wait (actions run in the order given on the command line).
//   --screenshot <name>            Capture an intermediate screenshot named <name>.png.
//   --no-session                   Do not open a session first.
//   --clean                        Delete the scratch root at exit (logs live in --out).
//   --verbose                      Print all app stderr as it arrives.
//   --help                         Show this help.
//
// Output: screenshot.png, tree.txt (readable snapshot), snapshot.json, state.json, app.log,
// plugin-index.txt (when --plugin-index printed anything), meta.json.
//
// plugin console.log lines stay in the app's in-app console; warnings and errors reach app.log
// as `plugin <id>: ...` and are printed at the end.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"

const SCRIPT_DIR = import.meta.dir
const REPO_ROOT = dirname(SCRIPT_DIR)
const DEFAULT_BINARY = "/Applications/OpenCode (Rune).app/Contents/MacOS/opencode-desktop"

const HELP = `Runs OpenCode (Rune) headless with a plugin folder and captures its UI.

Usage:
  bun scripts/rune-shot.ts --plugin rune --dir /path/to/project --keys "cmd+shift+g" --wait 2 --out /tmp/shot

Options:
  --plugin, --plugin-dir <path>  Plugin folder or folder of plugins (repeatable; default <repo>/rune)
  --dir <path>                   Project directory (default: .)
  --server <url>                 OpenCode server (default: opencode service status)
  --password <password>          Basic-auth password (default: OPENCODE_SERVER_PASSWORD/service)
  --session <text|first|none>    Session to open first (default: first)
  --out <dir>                    Output directory (default: <tmp>/rune-shot/<timestamp>)
  --root <dir>                   Scratch root for RUNE_DIRS_ROOT and the drive manifest
  --viewport <WxH>               Viewport in points (default: 1280x800)
  --scale <n>                    Device pixels per point (default: 2)
  --theme dark|light             Appearance (default: dark)
  --timeout <seconds>            Startup and wait budget (default: 30)
  --binary <path>                Rune executable
  --keys <chord[,chord]>         Press chords, in order
  --command <text>               Run a command through the command palette
  --click <text>                 Click the first node whose label matches text
  --type <text>                  Type into the focused editor
  --wait <seconds>               Wait
  --screenshot <name>            Capture name.png at this point
  --no-session                   Stay on the initial draft
  --clean                        Delete the scratch root at exit
  --verbose                      Print all app stderr
  --help                         This help
`

type Action =
  | { kind: "keys"; value: string }
  | { kind: "command"; value: string }
  | { kind: "click"; value: string }
  | { kind: "type"; value: string }
  | { kind: "wait"; seconds: number }
  | { kind: "screenshot"; name: string }

type Options = {
  plugins: string[]
  dir: string
  server?: string
  password?: string
  session: string
  out?: string
  root?: string
  viewport: { cols: number; rows: number }
  scale: number
  theme: "dark" | "light"
  timeout: number
  binary: string
  clean: boolean
  verbose: boolean
}

type Node = {
  id: string
  parent?: string
  role: string
  label?: string
  element: number
  focused?: boolean
  selected?: boolean
  expanded?: boolean
}

type Element = {
  id: string
  num: number
  x: number
  y: number
  width: number
  height: number
  clickable: boolean
  focused: boolean
  editor: boolean
}

type Snapshot = { format: string; nodes: Node[] }
type State = { focused: { renderable?: number; editor?: boolean }; elements: Element[] }
type CapturedImage = { format: string; width: number; height: number; scale: number; data: string }

const actions: Action[] = []

function fail(message: string): never {
  throw new Error(message)
}

function usageError(message: string): never {
  console.error(`rune-shot: ${message}\n`)
  console.error(HELP)
  process.exit(2)
}

function parseViewport(value: string) {
  const match = /^(\d+)x(\d+)$/.exec(value.trim())
  if (!match) usageError(`--viewport expects WxH, got ${JSON.stringify(value)}`)
  const cols = Number(match[1])
  const rows = Number(match[2])
  if (cols < 1 || rows < 1) usageError("--viewport values must be positive")
  return { cols, rows }
}

function parseOptions(argv: string[]): Options {
  const options: Options = {
    plugins: [],
    dir: process.cwd(),
    session: "first",
    viewport: { cols: 1280, rows: 800 },
    scale: 2,
    theme: "dark",
    timeout: 30,
    binary: process.env.RUNE_APP ?? DEFAULT_BINARY,
    clean: false,
    verbose: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = () => {
      const next = argv[++i]
      if (next === undefined) usageError(`${arg} needs a value`)
      return next
    }
    switch (arg) {
      case "--plugin":
      case "--plugin-dir":
        options.plugins.push(value())
        break
      case "--dir":
        options.dir = value()
        break
      case "--server":
        options.server = value()
        break
      case "--password":
        options.password = value()
        break
      case "--session":
        options.session = value()
        break
      case "--out":
        options.out = value()
        break
      case "--root":
        options.root = value()
        break
      case "--viewport":
        options.viewport = parseViewport(value())
        break
      case "--scale": {
        const scale = Number(value())
        if (!Number.isFinite(scale) || scale <= 0) usageError("--scale must be a positive number")
        options.scale = scale
        break
      }
      case "--theme": {
        const theme = value()
        if (theme !== "dark" && theme !== "light") usageError("--theme must be dark or light")
        options.theme = theme
        break
      }
      case "--timeout": {
        const timeout = Number(value())
        if (!Number.isFinite(timeout) || timeout <= 0) usageError("--timeout must be a positive number")
        options.timeout = timeout
        break
      }
      case "--binary":
        options.binary = value()
        break
      case "--keys":
        actions.push({ kind: "keys", value: value() })
        break
      case "--command":
        actions.push({ kind: "command", value: value() })
        break
      case "--click":
        actions.push({ kind: "click", value: value() })
        break
      case "--type":
        actions.push({ kind: "type", value: value() })
        break
      case "--wait": {
        const seconds = Number(value())
        if (!Number.isFinite(seconds) || seconds < 0) usageError("--wait must be a non-negative number")
        actions.push({ kind: "wait", seconds })
        break
      }
      case "--screenshot":
        actions.push({ kind: "screenshot", name: value() })
        break
      case "--no-session":
        options.session = "none"
        break
      case "--clean":
        options.clean = true
        break
      case "--verbose":
        options.verbose = true
        break
      case "--help":
      case "-h":
        console.log(HELP)
        process.exit(0)
      default:
        usageError(`unknown option ${arg}`)
    }
  }
  return options
}

function serviceUrl() {
  const status = Bun.spawnSync(["opencode", "service", "status"], { stdout: "pipe", stderr: "ignore" })
  if (status.exitCode !== 0) return undefined
  const first = status.stdout.toString().split("\n")[0]?.trim()
  if (!first || !first.startsWith("http")) return undefined
  return first.replace("0.0.0.0", "127.0.0.1").replace("localhost", "127.0.0.1")
}

function servicePassword() {
  const password = Bun.spawnSync(["opencode", "service", "get", "password"], { stdout: "pipe", stderr: "ignore" })
  return password.exitCode === 0 ? password.stdout.toString().trim() : ""
}

function sameOrigin(a: string, b: string) {
  try {
    return new URL(a).origin === new URL(b).origin
  } catch {
    return false
  }
}

function resolvePlugin(input: string) {
  const expanded = input.startsWith("~/") ? join(homedir(), input.slice(2)) : input
  const candidates = isAbsolute(expanded)
    ? [expanded]
    : [resolve(process.cwd(), expanded), resolve(SCRIPT_DIR, expanded), resolve(REPO_ROOT, expanded)]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) fail(`plugin folder not found: ${input} (looked in ${candidates.join(", ")})`)
  if (existsSync(join(found, "plugin.toml"))) return found
  const nested = readdirSync(found, { withFileTypes: true }).some(
    (entry) => entry.isDirectory() && existsSync(join(found, entry.name, "plugin.toml")),
  )
  if (nested) return found
  fail(`${found} is neither a plugin folder (plugin.toml) nor a folder of plugin folders`)
}

function pluginFolders(input: string) {
  const found = resolvePlugin(input)
  if (existsSync(join(found, "plugin.toml"))) return [found]
  return readdirSync(found, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(found, entry.name, "plugin.toml")))
    .map((entry) => join(found, entry.name))
}

function normalize(text: string) {
  return text.replace(/\s+/g, " ").trim().toLowerCase()
}

function treeText(nodes: Node[]) {
  const byId = new Map<string, Node>()
  for (const node of nodes) byId.set(node.id, node)
  const depthOf = (node: Node) => {
    let depth = 0
    let parent = node.parent
    while (parent && byId.has(parent) && depth < 40) {
      depth++
      parent = byId.get(parent)?.parent
    }
    return depth
  }
  const lines = nodes.map((node) => {
    const bits = [`#${node.element}`, node.role]
    if (node.label) bits.push(JSON.stringify(node.label))
    if (node.focused) bits.push("focused")
    if (node.selected) bits.push("selected")
    if (node.expanded !== undefined) bits.push(node.expanded ? "expanded" : "collapsed")
    bits.push(`id=${node.id}`)
    return `${"  ".repeat(depthOf(node))}${bits.join(" ")}`
  })
  return `${lines.join("\n")}\n`
}

class Ui {
  private socket: WebSocket
  private nextId = 1
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  constructor(socket: WebSocket) {
    this.socket = socket
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number
        result?: unknown
        error?: { message?: string }
      }
      if (message.id === undefined) return
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error) entry.reject(new Error(message.error.message ?? "the drive endpoint returned an error"))
      else entry.resolve(message.result)
    }
    socket.onclose = () => {
      for (const [id, entry] of this.pending) {
        this.pending.delete(id)
        clearTimeout(entry.timer)
        entry.reject(new Error("the drive endpoint closed"))
      }
    }
  }

  call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.nextId++
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} did not answer in 30s`))
      }, 30_000)
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject, timer })
      this.socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
    })
  }

  close() {
    try {
      this.socket.close()
    } catch {
      // already closed
    }
  }
}

function chord(spec: string) {
  const modifiers: Record<string, boolean> = {}
  let key = ""
  for (const part of spec.split("+")) {
    const token = part.trim()
    if (!token) continue
    const lower = token.toLowerCase()
    // "mod" is the primary shortcut key: ⌘ on macOS, Ctrl elsewhere.
    if (lower === "cmd" || lower === "command" || lower === "super" || lower === "logo" || lower === "mod") {
      if (process.platform === "darwin" || lower === "super" || lower === "logo") modifiers.super = true
      else modifiers.ctrl = true
    } else if (lower === "ctrl" || lower === "control") {
      modifiers.ctrl = true
    } else if (lower === "alt" || lower === "opt" || lower === "option") {
      modifiers.meta = true
    } else if (lower === "shift") {
      modifiers.shift = true
    } else {
      key = token.length === 1 ? token.toLowerCase() : lower
    }
  }
  if (!key) fail(`${JSON.stringify(spec)} names modifiers but no key`)
  return { key, modifiers }
}

async function main() {
  const options = parseOptions(process.argv.slice(2))
  const projectDir = resolve(options.dir)
  if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) fail(`--dir is not a folder: ${projectDir}`)
  if (!existsSync(options.binary)) fail(`Rune executable not found: ${options.binary}`)

  const discovered = serviceUrl()
  const server = options.server ?? discovered ?? "http://127.0.0.1:4096"
  const password =
    options.password ?? process.env.OPENCODE_SERVER_PASSWORD ?? (discovered && sameOrigin(server, discovered) ? servicePassword() : "")

  const inputs = options.plugins.length
    ? options.plugins
    : existsSync(join(REPO_ROOT, "rune", "plugin.toml"))
      ? [join(REPO_ROOT, "rune")]
      : []
  const plugins = inputs.map(resolvePlugin)

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
  const out = resolve(options.out ?? join(tmpdir(), "rune-shot", timestamp))
  mkdirSync(out, { recursive: true })

  const root = options.root ? resolve(options.root) : mkdtempSync(join(tmpdir(), "rune-shot-run-"))
  const instances = join(root, "instances")
  const dirs = join(root, "dirs")
  mkdirSync(instances, { recursive: true })
  mkdirSync(dirs, { recursive: true })

  // The app takes one --plugin-dir. Several folders are staged behind one parent of symlinks.
  const pluginArgs = plugins.length <= 1 ? plugins : [join(root, "plugins")]
  if (plugins.length > 1) {
    const staging = join(root, "plugins")
    rmSync(staging, { recursive: true, force: true })
    mkdirSync(staging, { recursive: true })
    for (const [index, folder] of plugins.flatMap(pluginFolders).entries()) {
      const target = join(staging, `${basename(folder)}-${index}`)
      try {
        symlinkSync(folder, target, "dir")
      } catch {
        cpSync(folder, target, { recursive: true })
      }
    }
  }

  const listener = Bun.serve({ port: 0, fetch: () => new Response("") })
  const port = listener.port
  listener.stop(true)

  const name = `rune-shot-${Date.now().toString(36)}`
  writeFileSync(
    join(instances, `${name}.json`),
    JSON.stringify(
      {
        endpoints: { ui: `ws://127.0.0.1:${port}` },
        viewport: { cols: options.viewport.cols, rows: options.viewport.rows },
        display: { scale: options.scale, theme: options.theme },
      },
      null,
      2,
    ),
  )

  const cmd = [
    options.binary,
    "--server",
    server,
    "--directory",
    projectDir,
    ...pluginArgs.flatMap((plugin) => ["--plugin-dir", plugin]),
    "--plugin-index",
  ]
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    OPENCODE_DRIVE: name,
    DRIVE_REGISTRY_DIR: instances,
    RUNE_DIRS_ROOT: dirs,
    OPENCODE_NO_LOCAL_SERVER: "1",
  }
  if (password) env.OPENCODE_SERVER_PASSWORD = password
  else delete env.OPENCODE_SERVER_PASSWORD

  const proc = Bun.spawn({
    cmd,
    cwd: projectDir,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })

  const logLines: string[] = []
  const record = (line: string) => {
    logLines.push(line)
    if (
      options.verbose ||
      /^plugin index: error:|^plugin (?!index:)|^rune-drive:|panic|^error/i.test(line)
    ) {
      console.log(line)
    }
  }
  const consume = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    let buffer = ""
    for await (const chunk of stream) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) record(line)
    }
    if (buffer) record(buffer)
  }
  const logs = Promise.all([consume(proc.stdout), consume(proc.stderr)])

  let ui: Ui | undefined
  let shutdown = false
  const stop = async () => {
    if (shutdown) return
    shutdown = true
    ui?.close()
    if (proc.exitCode === null) {
      proc.kill("SIGTERM")
      const result = await Promise.race([proc.exited, Bun.sleep(3000).then(() => "timeout" as const)])
      if (result === "timeout" && proc.exitCode === null) proc.kill("SIGKILL")
    }
    await logs
    if (options.clean) rmSync(root, { recursive: true, force: true })
  }

  try {
    console.log(`rune-shot: scratch root ${root}`)
    console.log(`rune-shot: server ${server}`)
    console.log(`rune-shot: plugins ${plugins.length ? plugins.join(", ") : "(none)"}`)

    const deadline = Date.now() + options.timeout * 1000
    let socket: WebSocket | undefined
    while (!socket) {
      if (Date.now() > deadline) {
        const exited = proc.exitCode === null ? "" : ` (app exited with ${proc.exitCode})`
        fail(`the drive endpoint at ws://127.0.0.1:${port} did not open in ${options.timeout}s${exited}`)
      }
      try {
        const candidate = new WebSocket(`ws://127.0.0.1:${port}`)
        await new Promise<void>((resolveOpen, rejectOpen) => {
          candidate.onopen = () => resolveOpen()
          candidate.onerror = () => rejectOpen(new Error("connect failed"))
        })
        socket = candidate
      } catch {
        await Bun.sleep(150)
      }
    }
    ui = new Ui(socket)

    const handshake = await ui.call<{ protocolVersion: number; server: { name: string; version: string }; capabilities: string[]; surface: string }>(
      "simulation.handshake",
      {
        client: { name: "rune-shot", version: "1.0.0" },
        offeredVersions: [1],
        expectedRole: "ui",
        requiredCapabilities: [
          "ui.state",
          "ui.snapshot",
          "ui.captureImage",
          "ui.type",
          "ui.press",
          "ui.enter",
          "ui.matches",
          "ui.click",
        ],
      },
    )

    const snapshot = async (): Promise<Snapshot> => ui!.call<Snapshot>("ui.snapshot")
    const state = async (): Promise<State> => ui!.call<State>("ui.state")

    const hasSwitcher = async () => (await snapshot()).nodes.some((node) => node.id === "switcher-input")

    const waitFor = async <T>(read: () => Promise<T | undefined>, what: string, seconds = options.timeout): Promise<T> => {
      const end = Date.now() + seconds * 1000
      while (Date.now() < end) {
        const value = await read()
        if (value !== undefined) return value
        await Bun.sleep(150)
      }
      fail(`timed out after ${seconds}s waiting for ${what}`)
    }

    const press = async (spec: string) => {
      const { key, modifiers } = chord(spec)
      await ui!.call("ui.press", { key, modifiers })
    }

    const pressAll = async (spec: string) => {
      for (const part of spec.split(",")) {
        if (!part.trim()) continue
        await press(part.trim())
        await Bun.sleep(120)
      }
    }

    const clickNode = async (node: Node) => {
      const elements = await state()
      const element = elements.elements.find((candidate) => candidate.num === node.element)
      if (element) {
        await ui!.call("ui.click", { target: node.element, x: element.width / 2, y: element.height / 2 })
      } else {
        // A semantic-only node (a group with a label) clicks its centre by its id.
        await ui!.call("ui.click", { target: node.element, x: 0, y: 0, semantic: { id: node.id } })
      }
      await Bun.sleep(150)
    }

    const openPalette = async () => {
      if (await hasSwitcher()) {
        await press("escape")
        await Bun.sleep(150)
      }
      await pressAll("cmd+k")
      await waitFor(async () => ((await hasSwitcher()) ? true : undefined), "the command palette", 5)
      await Bun.sleep(250)
    }

    const closePalette = async () => {
      if (await hasSwitcher()) {
        await press("escape")
        await Bun.sleep(200)
      }
    }

    const openSession = async () => {
      if (options.session === "none") return
      await openPalette()
      if (options.session !== "first") {
        await ui!.call("ui.type", { text: options.session })
        await Bun.sleep(500)
      }
      const row = await waitFor(
        async () => {
          const nodes = (await snapshot()).nodes
          const rows = nodes.filter((node) => node.id.startsWith("palette-row-session:") && node.role === "option")
          if (options.session === "first") return rows[0]
          const wanted = normalize(options.session)
          return rows.find((node) => (node.label ? normalize(node.label).includes(wanted) : false) || node.id.includes(options.session))
        },
        "a session in the command palette",
        Math.min(options.timeout, 8),
      ).catch(async (error) => {
        await closePalette()
        if (options.session !== "first") fail((error as Error).message)
        console.log("rune-shot: no sessions on this server; staying on the draft")
        return undefined
      })
      if (!row) return
      console.log(`rune-shot: opening session ${JSON.stringify(row.label ?? row.id)}`)
      await clickNode(row)
      await waitFor(async () => ((await snapshot()).nodes.some((node) => node.id === "session") ? true : undefined), "the session view", 8)
      await Bun.sleep(500)
    }

    const findCommand = async (query: string) => {
      await openPalette()
      await ui!.call("ui.type", { text: query })
      await Bun.sleep(500)
      const wanted = normalize(query)
      return waitFor(
        async () => {
          const rows = (await snapshot()).nodes.filter(
            (node) => node.id.startsWith("palette-row-command:") && (node.label ? normalize(node.label).includes(wanted) : false),
          )
          return rows.find((node) => normalize(node.label!) === wanted) ?? rows[0]
        },
        `a command matching ${JSON.stringify(query)}`,
        3,
      ).catch(() => undefined)
    }

    const runCommand = async (text: string) => {
      // The full title first; if a "Section: Title" prefix isn't part of the row label, retry without it.
      let row = await findCommand(text)
      const title = text.replace(/^[^:]{1,40}: /, "").trim()
      if (!row && title && title !== text) row = await findCommand(title)
      if (row) {
        await clickNode(row)
        await Bun.sleep(400)
        return
      }
      const commands = (await snapshot()).nodes
        .filter((node) => node.id.startsWith("palette-row-command:"))
        .slice(0, 12)
        .map((node) => JSON.stringify(node.label))
        .join(", ")
      await closePalette()
      fail(`no command matches ${JSON.stringify(text)}${commands ? ` (palette commands: ${commands})` : ""}`)
    }

    const clickText = async (text: string) => {
      const nodes = (await snapshot()).nodes
      const wanted = normalize(text)
      const labeled = nodes.filter((node) => node.label !== undefined)
      const exact = labeled.filter((node) => normalize(node.label!) === wanted)
      const contains = labeled.filter((node) => normalize(node.label!).includes(wanted))
      const node = exact[0] ?? contains[0]
      if (!node) {
        const nearby = labeled
          .filter((candidate) => candidate.role === "button" || candidate.role === "option" || candidate.role === "tab")
          .slice(0, 25)
          .map((candidate) => JSON.stringify(candidate.label))
          .join(", ")
        fail(`no visible node matches ${JSON.stringify(text)}${nearby ? ` (visible: ${nearby})` : ""}`)
      }
      await clickNode(node)
      await Bun.sleep(200)
    }

    const capture = async (filename: string) => {
      const image = await ui!.call<CapturedImage>("ui.captureImage")
      const bytes = Buffer.from(image.data, "base64")
      writeFileSync(join(out, filename), bytes)
      return { width: image.width, height: image.height, bytes: bytes.length, file: join(out, filename) }
    }

    const writeRun = async () => {
      const snap = await snapshot()
      const current = await state()
      writeFileSync(join(out, "snapshot.json"), JSON.stringify(snap, null, 2) + "\n")
      writeFileSync(join(out, "state.json"), JSON.stringify(current, null, 2) + "\n")
      writeFileSync(join(out, "tree.txt"), treeText(snap.nodes))
      writeFileSync(join(out, "app.log"), logLines.join("\n") + "\n")
      const index = logLines.filter((line) => line.startsWith("plugin index:"))
      if (index.length) writeFileSync(join(out, "plugin-index.txt"), index.join("\n") + "\n")
      // A machine without a usable GPU still gets the tree and log.
      const shot = await capture("screenshot.png").catch((error) => {
        console.error(`rune-shot: screenshot failed: ${error instanceof Error ? error.message : String(error)}`)
        return undefined
      })
      writeFileSync(
        join(out, "meta.json"),
        JSON.stringify(
          {
            app: handshake.server,
            protocolVersion: handshake.protocolVersion,
            surface: handshake.surface,
            capabilities: handshake.capabilities,
            server,
            project: projectDir,
            plugins,
            viewport: options.viewport,
            scale: options.scale,
            theme: options.theme,
            root,
            screenshot: shot ? { width: shot.width, height: shot.height } : null,
            nodes: snap.nodes.length,
          },
          null,
          2,
        ) + "\n",
      )
      return { snap, shot, index }
    }

    // The first frame comes before the server's data; the palette wait below covers the rest.
    await waitFor(async () => ((await snapshot()).nodes.length > 0 ? true : undefined), "the first frame", 10)
    await Bun.sleep(500)

    // An action that fails still leaves a screenshot, tree and log of where it stopped.
    let failure: unknown
    try {
      await openSession()

      for (const action of actions) {
        switch (action.kind) {
          case "keys":
            console.log(`rune-shot: keys ${action.value}`)
            await pressAll(action.value)
            break
          case "command":
            console.log(`rune-shot: command ${JSON.stringify(action.value)}`)
            await runCommand(action.value)
            break
          case "click":
            console.log(`rune-shot: click ${JSON.stringify(action.value)}`)
            await clickText(action.value)
            break
          case "type":
            console.log(`rune-shot: type ${JSON.stringify(action.value)}`)
            await ui!.call("ui.type", { text: action.value })
            await Bun.sleep(150)
            break
          case "wait":
            console.log(`rune-shot: wait ${action.seconds}s`)
            await Bun.sleep(action.seconds * 1000)
            break
          case "screenshot": {
            const shot = await capture(`${action.name}.png`)
            console.log(`rune-shot: screenshot ${shot.file} (${shot.width}x${shot.height})`)
            break
          }
        }
      }
    } catch (error) {
      failure = error
    }

    const { snap, shot, index } = await writeRun()
    console.log("")
    console.log(`rune-shot: app ${handshake.server.name} ${handshake.server.version} (protocol ${handshake.protocolVersion}, ${handshake.surface})`)
    if (shot) console.log(`rune-shot: screenshot ${shot.file} (${shot.width}x${shot.height})`)
    else process.exitCode = 1
    console.log(`rune-shot: tree ${join(out, "tree.txt")} (${snap.nodes.length} nodes)`)
    console.log(`rune-shot: snapshot ${join(out, "snapshot.json")}`)
    console.log(`rune-shot: state ${join(out, "state.json")}`)
    console.log(`rune-shot: app log ${join(out, "app.log")}`)
    if (index.length) {
      // Print the dev plugins' own lines; the full index (every built-in included) is on disk.
      const dev = new Set(
        index
          .filter((line) => line.startsWith("plugin index: plugin:") && /, Dev,/.test(line))
          .map((line) => /^plugin index: plugin: (\S+)/.exec(line)?.[1])
          .filter((id): id is string => id !== undefined),
      )
      const relevant = index.filter(
        (line) =>
          line.startsWith("plugin index: error:") ||
          (dev.size > 0 && [...dev].some((id) => line.startsWith(`plugin index: plugin: ${id} `) || line.includes(`: ${id}.`))),
      )
      console.log(`rune-shot: plugin index (${index.length} lines, ${join(out, "plugin-index.txt")})`)
      for (const line of relevant) console.log(`  ${line.replace(/^plugin index: /, "")}`)
    }
    const pluginErrors = logLines.filter((line) => /^plugin .+: /.test(line) && !line.startsWith("plugin index:"))
    const indexErrors = index.filter((line) => line.startsWith("plugin index: error:"))
    if (pluginErrors.length || indexErrors.length) {
      console.log("rune-shot: plugin errors")
      for (const line of new Set([...indexErrors, ...pluginErrors])) console.log(`  ${line}`)
    } else {
      console.log("rune-shot: plugin errors: none on stderr")
    }
    console.log(`rune-shot: scratch root ${root}${options.clean ? " (cleaned)" : ""}`)
    if (failure) throw failure
  } finally {
    await stop()
  }
}

try {
  await main()
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`rune-shot: ${message}`)
  process.exitCode = 1
}
