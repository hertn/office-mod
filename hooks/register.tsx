import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface as $, Register, Timer } from 'claude-code'

import type { Activity, Call, Desk, Hired, Life, Mood, Seen, Viewing } from '../types'

// The engine has these; its type library does not list them yet.
declare global {
  interface Uint8Array { toBase64(): string }
  interface Uint8ArrayConstructor { fromBase64(text: string): Uint8Array<ArrayBuffer> }
}

const PANE = 'office'
// Running with no sign of life (tokens moving, a tool call in flight, a model request) for 5 min = slacking.
const SLACK_MS = 5 * 60 * 1000
const CHIME = 'assets/chime.wav'
// Last 20 tool calls per agent id, from tool.call events.
const activity = atom({ plugin: 'office', key: 'activity' } as const, {}, { shape: 'activity-2' })
// Each agent's mood as last told, so a toast fires once per transition; and its clock-out time.
const seen = atom({ plugin: 'office', key: 'seen' } as const, {}, { shape: 'seen-1' })
// Tool calls in flight per agent id, keyed by tool_use_id: a long test run is work, not slacking.
const inflight = atom({ plugin: 'office', key: 'inflight' } as const, {}, { shape: 'inflight-1' })
// Each agent's last sign of life, kept across ticks since tokenSamples covers only ~80 s.
const life = atom({ plugin: 'office', key: 'life' } as const, {}, { shape: 'life-1' })
const demo = atom({ plugin: 'office', key: 'demo' } as const, false, { shape: 'demo-1' })
// Bumped every 5 s so idle timers redraw.
const tick = atom({ plugin: 'office', key: 'tick' } as const, 0, { shape: 'tick-1' })
// Whether the built-in agent list under the prompt shows every row; folded to one line by default.
const rowsOpen = atom({ plugin: 'office', key: 'rowsOpen' } as const, false, { shape: 'rowsOpen-1' })
// Finished cubicles kept until /office-clear, should the engine drop the agent from its list.
const kept = atom({ plugin: 'office', key: 'kept' } as const, {}, { shape: 'kept-1' })
// Cubicles cleared by /office-clear while finished; they come back only if the agent works again.
const cleared = atom({ plugin: 'office', key: 'cleared' } as const, [], { shape: 'cleared-1' })
// Cubicles opened with Expand, to show the full task, progress and recent tool calls.
const expanded = atom({ plugin: 'office', key: 'expanded' } as const, [], { shape: 'expanded-1' })

// The agent whose detail view is open, in the desktop app.
const viewing = atom({ plugin: 'office', key: 'viewing' } as const, null, { shape: 'viewing-1' })
const hired = atom({ plugin: 'office', key: 'hired' } as const, {}, { shape: 'hired-1' })
const reports = atom({ plugin: 'office', key: 'reports' } as const, {}, { shape: 'reports-1' })
const opened = atom({ plugin: 'office', key: 'opened' } as const, [], { shape: 'opened-1' })
const earlierOpen = atom({ plugin: 'office', key: 'earlierOpen' } as const, false, { shape: 'earlierOpen-1' })
// Clocked out: the newest few show, older ones fold into one row, and the oldest beyond that are dropped.
const RECENT = 5
const EARLIER = 50
const REPORT_MAX = 3000
const tasks = atom({ plugin: 'office', key: 'tasks' } as const, {}, { shape: 'tasks-1' })

// By status alone: taskStatus says completed as soon as a turn ends, though the agent waits on its own background job.
const isOut = (d: { status: string }) => d.status === 'completed' || d.status === 'failed' || d.status === 'killed'

// shortcut: assumed list prices in USD per million tokens [input, output], only used when the
// engine gives no agent.cost; check them against the real 5.5 price list if estimates matter.
const PRICES: [string, number, number][] = [['opus', 5, 25], ['sonnet', 3, 15], ['haiku', 1, 5]]
const price = (model = '') => PRICES.find(([k]) => model.includes(k)) ?? PRICES[1]!
const estimate = (a: AgentInfo) => {
  if (!a.usage?.length) return (a.tokenCount * price(a.model)[1]) / 1e6
  return a.usage.reduce((sum, u) => {
    const [, i, o] = price(u.model)
    return sum + (i * (u.input_tokens + 1.25 * u.cache_creation_input_tokens + 0.1 * u.cache_read_input_tokens) + o * u.output_tokens) / 1e6
  }, 0)
}

const MIN = 60 * 1000
const mocks = (now: number): Desk[] => [
  { id: 'm1', name: 'Research API rate limits', type: 'general-purpose', model: 'claude-sonnet-5-5', status: 'completed', taskStatus: 'completed',
    label: 'Found sizes for 8 items; report handed back.', startTime: now - 31 * MIN, tokens: 104000, lastAt: now - 29 * MIN, calls: 11,
    log: [{ tool: 'WebSearch', detail: 'api rate limit headers', at: now - 29 * MIN }], cost: 0.84, costIsEstimate: false, finishedAt: now - 29 * MIN,
    samples: [], running: [] },
  { id: 'm2', name: 'Build 3D model', type: 'general-purpose', model: 'claude-opus-5-5', status: 'running', taskStatus: 'running',
    label: 'Rendering the last preview, checking the light on the left side', startTime: now - 18 * MIN, tokens: 61000, lastAt: now - 8000, calls: 42,
    log: [{ tool: 'Write', detail: 'ball.py', at: now - 9 * MIN }, { tool: 'Bash', detail: 'blender -b -P ball.py -- wire', at: now - 7 * MIN },
      { tool: 'Bash', detail: 'blender -b -P ball.py -- clay', at: now - 4 * MIN }, { tool: 'Bash', detail: 'blender -b -P ball.py -- fina', at: now - 8000 }],
    cost: 1.27, costIsEstimate: true,
    samples: [58000, 58900, 59800, 61000], running: [], reqAt: now - 6000 },
  { id: 'm3', name: 'Review login form', type: 'agent-skills:code-reviewer', model: 'claude-sonnet-5-5', status: 'running', taskStatus: 'running',
    label: 'Waiting on nothing in particular', startTime: now - 12 * MIN, tokens: 9000, lastAt: now - 6 * MIN, calls: 3,
    log: [{ tool: 'Read', detail: 'LoginForm.tsx', at: now - 6 * MIN }], cost: 0.06, costIsEstimate: false,
    samples: [9000, 9000, 9000], running: [], reqAt: now - 6 * MIN },
  { id: 'm4', name: 'Find flaky test cause', type: 'Explore', model: 'claude-haiku-5-5', status: 'failed', taskStatus: 'failed',
    label: 'Search returned nothing usable', startTime: now - 9 * MIN, tokens: 4000, lastAt: now - 7 * MIN, calls: 2,
    log: [{ tool: 'WebSearch', detail: 'jest timeout flaky', at: now - 7 * MIN, id: 'm4-1' }], cost: 0.01, costIsEstimate: false, finishedAt: now - 7 * MIN,
    samples: [], running: [] },
  { id: 'm5', name: 'Write README', type: 'general-purpose', model: 'claude-haiku-5-5', status: 'pending', taskStatus: 'pending',
    label: 'Starting up', startTime: now - 10000, tokens: 0, lastAt: now - 10000, calls: 0, log: [], cost: 0, costIsEstimate: false,
    samples: [], running: [] },
  { id: 'm6', name: 'Run full test suite', type: 'general-purpose', model: 'claude-sonnet-5-5', status: 'running', taskStatus: 'running',
    label: 'Running the integration tests', startTime: now - 52 * MIN, tokens: 33000, lastAt: now - 47 * MIN, calls: 9,
    log: [{ tool: 'Bash', detail: 'npm test -- --runInBand', at: now - 47 * MIN }], cost: 0.31, costIsEstimate: false,
    samples: [33000, 33000, 33000], running: [{ tool: 'Bash', detail: 'npm test -- --runInBand', at: now - 47 * MIN }], reqAt: now - 47 * MIN },
  { id: 'm7', name: 'Plan the migration', type: 'Plan', model: 'claude-opus-5-5', status: 'waiting', taskStatus: 'running',
    label: 'Waiting for the research agent to report', startTime: now - 25 * MIN, tokens: 48000, lastAt: now - 15 * MIN, calls: 14,
    log: [{ tool: 'Agent', detail: 'Research schema history', at: now - 15 * MIN }], cost: 0.92, costIsEstimate: false,
    samples: [48000, 48000], running: [], reqAt: now - 15 * MIN },
  // Finished ones, so the demo has a full Clocked out section and a few earlier.
  ...([['Rename the photo folders', 3, 1], ['Compare two backup tools', 8, 2], ['Check links on the site', 11, 4], ['Translate the menu', 7, 5],
    ['Fix the clock widget', 13, 6], ['Sort old invoices', 44, 33], ['Pick a font for the logo', 49, 41]] as const).map(([name, from, to], i): Desk => ({
    id: `m${i + 8}`, name, type: 'general-purpose', model: 'claude-haiku-5-5', status: 'completed', taskStatus: 'completed', label: name,
    startTime: now - from * MIN, tokens: 8000, lastAt: now - to * MIN, calls: 3, log: [], cost: 0.05 * (i + 1), costIsEstimate: false,
    finishedAt: now - to * MIN, samples: [], running: [] })),
]
const isMock = (id: string) => /^m\d+$/.test(id)

// Three made-up renders of a ball, the demo's pictures: wireframe, clay, finished.
const demoRender = (step: number): Picture => {
  const [w, h, rad] = [320, 200, 70]
  const px = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [u, v] = [(x - w / 2) / rad, (y - 95) / rad]
    const z = Math.sqrt(Math.max(0, 1 - u * u - v * v))
    const isBall = u * u + v * v < 1
    const isShadow = step > 0 && (u - 0.25) ** 2 + ((v - 1.05) * 5) ** 2 < 1
    const isLine = [Math.atan2(u, z), Math.asin(Math.max(-1, Math.min(1, v)))].some(t => Math.abs(t * 4 - Math.round(t * 4)) < 0.08)
    const light = 0.2 + 0.8 * Math.max(0, -0.5 * u - 0.6 * v + 0.62 * z)
    const base = step === 2 ? (Math.round(Math.atan2(u, z) * 2) % 2 ? [235, 90, 60] : [250, 235, 215]) : [190, 190, 195]
    const rgb = isBall ? (step === 0 ? (isLine ? [120, 200, 255] : [30, 34, 44]) : base.map(c => c * light)) : isShadow ? [28, 30, 36] : y > 150 && step > 0 ? [62, 66, 78] : [44, 48, 60]
    px.set([...rgb, 255], (y * w + x) * 4)
  }
  return { rgba: px.toBase64(), width: w, height: h }
}
let renders: Picture[] | undefined
// What the mock agents would have in their transcripts.
const DEMO: Record<string, Partial<Digest> & { task?: string }> = {
  m1: { report: 'Found the size limits for 8 items. Two of them changed this year; the table is in the notes.' },
  m2: { task: 'Build a 3D model of a striped beach ball in Blender. Plan the shape first, then write one Python script that makes it. '
      + 'Render a wireframe, a clay preview and a finished picture, and fix what looks wrong between them. Keep the light soft and '
      + 'from the top left, the background plain and dark, and the stripes even. Report the script you wrote, the render settings and anything left open.',
    said: 'The clay preview looks round and the light is right. Rendering the finished picture with the stripes now.' },
  m4: { failed: new Set(['m4-1']) },
  m8: { report: '**Renamed 214 folders** to `YYYY-MM-DD place`.\n\n- 3 had no date in any photo and were left as they were.\n- No file was moved.' },
  m9: { report: '## Result\n\nBoth tools restore correctly; the second one is twice as fast over the network.\n\n| Tool | Time |\n| --- | --- |\n| A | 14 min |\n| B | 7 min |' },
  m10: { report: 'All 86 links work except two: the old shop page and the 2019 press kit.' },
  m11: { report: 'Translated 41 menu items into Finnish and Estonian. Two dish names were kept as they are.' },
  m12: { report: 'The widget lost an hour because it ignored daylight saving time. Fixed and tested on both dates.' },
  m13: { report: 'Sorted 320 invoices into folders by year.' },
  m14: { report: 'Three fonts fit; the narrow one reads best at small sizes.' },
}

const ago = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}
const usd = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`)
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5)
const oneLine = (s: string) => s.split('\n').filter(Boolean).slice(-1).join(' ').slice(0, 80)

const short = (ms: number) => {
  const m = Math.floor(Math.max(0, ms) / MIN)
  return ms < MIN ? `${Math.round(Math.max(0, ms) / 1000)}s` : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

// Mood, the slacking note shown on the cubicle, and the last sign of life to keep for the next tick.
const pulse = (d: Desk, prev: Life | undefined, now: number): { mood: Mood; reason: string; life: Life } => {
  const rose = d.samples.some((v, i) => i > 0 && v > d.samples[i - 1]!) || (prev !== undefined && d.tokens > prev.tokens)
  const call = d.running.reduce<Call | undefined>((a, c) => (a && a.at <= c.at ? a : c), undefined)
  const at = Math.max(prev?.at ?? 0, d.startTime, d.lastAt, d.reqAt ?? 0, rose || call ? now : 0)
  const life = { at, tokens: d.tokens }
  if (d.status === 'failed' || d.status === 'killed') return { mood: 'failed', reason: '', life }
  if (d.status === 'completed') return { mood: 'done', reason: '', life }
  if (d.status === 'waiting') return { mood: 'waiting', reason: d.taskStatus === 'completed' ? 'waiting on a job' : '', life }
  if (d.status === 'pending') return { mood: 'working', reason: '', life }
  if (d.status !== 'running') return { mood: 'idle', reason: '', life }
  if (call || rose || (d.reqAt !== undefined && now - d.reqAt < SLACK_MS)) return { mood: 'working', reason: '', life }
  if (now - at >= SLACK_MS) return { mood: 'slacking', reason: `SLACKING · quiet ${short(now - at)}`, life }
  return { mood: 'working', reason: '', life }
}

// Short detail of a call: the Bash command's start, a file's basename, else the first string argument.
const detailOf = (e: object, max = 30) => {
  const a = e as Record<string, unknown>
  const file = [a.file_path, a.notebook_path, a.path].find(v => typeof v === 'string') as string | undefined
  const text = file?.split('/').pop() ?? [a.command, a.pattern, a.url, a.query, a.description, a.prompt].find(v => typeof v === 'string')
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').slice(0, max) : ''
}

type Picture = { png: string } | { rgba: string; width: number; height: number }
// A picture the agent made: a file it saved (`path`), an image a tool returned (`data`, base64), or one ready to draw (`source`).
// `version` tells an overwritten file from the last one drawn; `at` is absent where the time is not known.
type Shot = { key: string; name: string; version: string; order: number; at?: number; call?: string; path?: string; data?: string; source?: Picture }
// What the detail view reads from one agent's transcript. `named`: image paths in its calls and results, with the calls that name them.
type Digest = {
  id: string; stamp: string; targets: Map<string, string>; failed: Set<string>; said: string; report: string
  shots: Shot[]; named: Map<string, Set<string>>; error?: string
}
const blank = (id: string, stamp = ''): Digest => ({ id, stamp, targets: new Map(), failed: new Set(), said: '', report: '', shots: [], named: new Map() })
const SHOTS = 6
// The most paths looked up per refresh, the newest named, and the largest file converted.
const PATHS = 60
const MAX_FILE = 40 * 1024 * 1024
// The open agent's alone, in memory only: opening another or dismissing it drops both.
let digest: Digest | undefined
const pictures = new Map<string, { version: string; picture: Picture | null }>()
const forget = () => {
  digest = undefined
  pictures.clear()
}

const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []

// Paths in a text that end like a picture. Splits, so a long text costs no more than its length: once at quotes and
// line ends, for a path with spaces, once at every separator.
const pathsIn = (text: string) => {
  const t = text.slice(0, 200000).replace(/file:\/\//g, ' ').replace(/\b[a-z][a-z+.-]{0,20}:\/\/\S+/gi, ' ')
  return [...t.split(/["'`\n]/).flatMap(s => [s, s.slice(Math.max(0, s.indexOf('/')))]), ...t.split(/[\s"'`<>|;&()=,[\]{}]+/)]
    .map(s => s.trim().replace(/[.,:]+$/, '').replace(/\\ /g, ' '))
    .filter(s => s.length < 1024 && /[^/]\.(png|jpe?g|webp|gif)$/i.test(s) && !s.startsWith('//'))
}
const resolvePath = (base: string, p: string) =>
  p.startsWith('/') ? p : p.startsWith('~/') ? `${/^\/(Users|home)\/[^/]+/.exec(base)?.[0] ?? ''}${p.slice(1)}` : `${base}/${p}`
// Where a call's relative paths may start: the agent's folder, and each folder its command changes to.
const basesOf = (cwd: string, command: unknown) =>
  [cwd, ...[...String(command ?? '').matchAll(/(?:^|[;&\n(])\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|)]+))/g)].map(m => resolvePath(cwd, m[1] ?? m[2] ?? m[3]!))]

async function readDigest($: $, d: Desk): Promise<Digest> {
  const stamp = [d.calls, d.running.length, d.reqAt, d.status, d.taskStatus].join()
  if (digest?.id === d.id && digest.stamp === stamp) return digest
  if (digest?.id !== d.id) forget()
  const out = blank(d.id, stamp)
  const mock = DEMO[d.id]
  if (mock) return (digest = { ...out, ...mock, shots: d.id === 'm2'
    ? (renders ??= [0, 1, 2].map(demoRender)).map((source, i) => ({ key: `demo-${i}`, name: `ball-${['wire', 'clay', 'final'][i]}.png`, version: '', order: i, at: d.lastAt - (2 - i) * 3 * MIN, source }))
    : [] })
  const found = await $.session.messages({ agentId: d.id, as: 'api' })
  if (!Array.isArray(found)) return { ...out, error: found.deny }
  const tools = new Map<string, { name: string; bases: string[] }>()
  const name = (id: string, texts: string[]) => {
    for (const base of tools.get(id)?.bases ?? []) for (const p of texts.flatMap(pathsIn)) {
      const path = resolvePath(base, p)
      const calls = out.named.get(path) ?? new Set()
      out.named.delete(path) // named again: back to the newest end
      out.named.set(path, calls.add(id))
    }
  }
  for (const { role, content } of found) for (const b of content) {
    if (role === 'assistant' && b.type === 'text' && String(b.text).trim()) out.said = String(b.text).trim()
    if (b.type === 'tool_use') {
      const input = (b.input ?? {}) as Record<string, unknown>
      tools.set(String(b.id), { name: String(b.name), bases: basesOf(d.cwd ?? '', input.command) })
      name(String(b.id), strings(input))
      out.targets.set(String(b.id), detailOf(input, 160))
      // An agent may hand its report back through this tool instead of its last text.
      if (b.name === 'SubagentHandback' && typeof input.message === 'string') out.report = input.message
    }
    if (b.type === 'tool_result') {
      const id = String(b.tool_use_id)
      if (b.is_error) out.failed.add(id)
      const blocks = Array.isArray(b.content) ? b.content : [{ type: 'text', text: b.content }]
      name(id, blocks.flatMap(c => (typeof c?.text === 'string' ? [c.text] : [])))
      const tool = tools.get(id)?.name ?? ''
      // What Read returns is a file's copy: the file itself counts, if the agent made it.
      if (tool !== 'Read') blocks.forEach((c, i) => {
        if (c?.type === 'image' && c.source?.type === 'base64') out.shots.push({
          key: `${id}-${i}`, name: tool.split('__').pop()!, version: '', order: out.shots.length, at: d.log.find(l => l.id === id)?.at, call: id, data: c.source.data,
        })
      })
    }
  }
  out.shots = [...new Map(out.shots.map(s => [s.data, s])).values()].slice(-SHOTS)
  out.named = new Map([...out.named].slice(-PATHS))
  return (digest = out)
}

// The pictures the agent made, newest first: files it named, there and changed since it started, and what its tools returned.
async function shotsOf($: $, d: Desk, dig: Digest): Promise<Shot[]> {
  const files = new Map<string, Shot>()
  const saved = new Set<string>() // calls whose picture is one of those files
  await Promise.all([...dig.named].map(async ([path, calls]) => {
    const f = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
    if (f?.kind !== 'file' || !f.size || f.size > MAX_FILE || f.mtimeMs <= (d.hiredAt ?? d.startTime)) return
    const key = f.realPath ?? path
    calls.forEach(c => saved.add(c))
    files.set(key, { key, name: key.split('/').pop()!, version: `${f.mtimeMs}-${f.size}`, order: f.mtimeMs, at: f.mtimeMs, path: key })
  }))
  // One with no known time is older than the last 20 calls: kept in order, from the agent's start.
  const returned = dig.shots.filter(s => !s.call || !saved.has(s.call)).map(s => ({ ...s, order: s.at ?? d.startTime + s.order }))
  const all = [...files.values(), ...returned].sort((x, y) => y.order - x.order).slice(0, SHOTS)
  const keys = new Set(all.map(s => s.key))
  for (const k of pictures.keys()) if (!keys.has(k.slice(k.indexOf(' ') + 1))) pictures.delete(k)
  return all
}

// The app draws PNG alone, 2 MiB for a whole pane, and pictures are often JPEG or larger: sips (macOS) makes a PNG of
// the first size that fits. Args: the file, or '' for base64 on stdin; byte limit; sizes. The temp folder goes at exit; the PATH keeps
// out Homebrew's GNU base64 and stat, which take other flags.
const SHRINK = `PATH=/usr/bin:/bin; d=$(mktemp -d) || exit 1; trap 'rm -rf "$d"' EXIT; src=$1; max=$2; shift 2; [ -n "$src" ] || { src=$d/a; base64 -D > "$src" || exit 1; }
for z in "$@"; do sips -s format png -Z "$z" "$src" --out "$d/b.png" >/dev/null 2>&1 || exit 1
[ "$(stat -f %z "$d/b.png")" -le "$max" ] && { base64 < "$d/b.png" | tr -d '\\n'; exit 0; }; done; exit 1`

// A picture ready to draw, or null where it cannot be made.
async function picture($: $, s: Shot, isLarge: boolean): Promise<Picture | null> {
  if (s.source) return s.source
  const key = `${isLarge ? 'large' : 'thumb'} ${s.key}`
  const last = pictures.get(key)
  if (last?.version === s.version) return last.picture
  const sizes = isLarge ? ['1950000', '1600', '1100', '700'] : ['330000', '480', '300', '200']
  const ran = await $.process.run(['/bin/sh', '-c', SHRINK, 'sh', s.path ?? '', ...sizes], { stdin: s.data ?? '', timeoutMs: 10000 }).catch(() => undefined)
  const made = ran?.exitCode === 0 && ran.stdout ? { png: ran.stdout } : null
  pictures.set(key, { version: s.version, picture: made })
  return made
}
// Height over width; a PNG keeps both in its header.
const ratio = (p: Picture) => {
  if ('rgba' in p) return p.height / p.width
  const v = new DataView(Uint8Array.fromBase64(p.png.slice(0, 32)).buffer)
  return v.getUint32(20) / v.getUint32(16)
}

async function desks($: $, now: number): Promise<Desk[]> {
  const acts = await read($, activity)
  const busy = await read($, inflight)
  const jobs = await read($, hired)
  const real: Desk[] = (await $.agent.list()).map(a => ({
    id: a.id, name: a.name ?? a.description, description: a.description, type: a.type, model: a.model, status: a.status, taskStatus: a.taskStatus,
    label: a.label, startTime: a.startTime, hiredAt: jobs[a.id]?.at ?? a.startTime, tokens: a.tokenCount, log: acts[a.id]?.log ?? [],
    lastAt: acts[a.id]?.log.at(-1)?.at ?? a.startTime, calls: acts[a.id]?.count ?? 0,
    cost: a.cost?.usd ?? estimate(a), costIsEstimate: !a.cost,
    samples: a.tokenSamples, running: Object.values(busy[a.id] ?? {}), reqAt: a.lastRequest?.at, cwd: a.cwd,
  }))
  const ids = new Set(real.map(d => d.id))
  const gone = Object.values(await read($, kept)).filter(d => !ids.has(d.id) && isOut(d))
  const hidden = new Set(await read($, cleared))
  // Numbered in hire order, once: a number stays through a move, a resume and a Clear.
  let last = Math.max(0, ...Object.values(jobs).map(j => j.no))
  const start = (d: Desk) => d.hiredAt ?? d.startTime
  return [...real, ...gone, ...((await read($, demo)) ? mocks(now) : [])]
    .sort((x, y) => start(x) - start(y))
    .map(d => ({ ...d, no: jobs[d.id]?.no ?? ++last }))
    .filter(d => !(hidden.has(d.id) && isOut(d)))
    .sort((x, y) => x.no - y.no)
}

// The agent's own words at the end: its handed-back report, else its last text. No model is asked.
async function reportOf($: $, id: string): Promise<string> {
  const rows = await $.session.messages({ agentId: id, last: 10 })
  if ('deny' in rows) return ''
  const handed = rows.flatMap(r => r.toolUses).filter(u => u.tool === 'SubagentHandback').at(-1)?.input.message
  return (typeof handed === 'string' ? handed : (rows.filter(r => r.role === 'assistant' && r.text.trim()).at(-1)?.text ?? '')).trim().slice(0, REPORT_MAX)
}
// Markdown signs off, line by line.
const plainLines = (md: string) => md.split('\n')
  .filter(l => !/^\s*(```|[-*_]{3,}\s*$|\|?[\s:|-]+\|\s*$)/.test(l))
  .map(l => l.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/^\s*\||\|\s*$/g, '').replace(/\s*\|\s*/g, ' · ').trim())
  .filter(Boolean)
// The first line that says something: not a heading, not a word or two.
const headline = (md: string) => {
  const body = plainLines(md.replace(/^\s*#{1,6}\s.*$/gm, ''))
  return (body.find(l => l.split(/\s+/).length > 2 && !l.endsWith(':')) ?? body[0] ?? plainLines(md)[0] ?? '').slice(0, 300)
}

// Hides finished cubicles until their agent works again: /office-clear, Clear read and Dismiss.
async function dismiss($: $, out: string[]) {
  await update($, cleared, c => [...new Set([...c, ...out])])
  await update($, kept, k => Object.fromEntries(Object.entries(k).filter(([id]) => !out.includes(id))))
  await update($, tasks, t => Object.fromEntries(Object.entries(t).filter(([id]) => !out.includes(id))))
  await update($, reports, t => Object.fromEntries(Object.entries(t).filter(([id]) => !out.includes(id))))
  await update($, opened, o => o.filter(id => !out.includes(id)))
  if (digest && out.includes(digest.id)) forget()
}

// /office-clear.
async function dismissDone($: $) {
  const out = (await desks($, await $.clock.now())).filter(isOut).map(d => d.id)
  await dismiss($, out)
  return out
}

// Runs on every tick: clock-out times, and a toast (and chime) on each transition.
async function check($: $) {
  const now = await $.clock.now()
  // A dismissed agent that works again gets its cubicle back, and keeps it when it finishes anew.
  const back = new Set((await $.agent.list()).filter(a => !isOut(a)).map(a => a.id))
  if ((await read($, cleared)).some(id => back.has(id))) await update($, cleared, c => c.filter(id => !back.has(id)))
  if ((await read($, opened)).some(id => back.has(id))) await update($, opened, o => o.filter(id => !back.has(id)))
  if (Object.keys(await read($, reports)).some(id => back.has(id))) await update($, reports, t => Object.fromEntries(Object.entries(t).filter(([id]) => !back.has(id))))
  const list = await desks($, now)
  const before = await read($, seen)
  const lives = await read($, life)
  const after: Record<string, Seen> = {}
  const nextLives: Record<string, Life> = {}
  const clockedOut: string[] = []
  list.forEach(d => {
    const p = pulse(d, lives[d.id], now)
    const mood = p.mood
    nextLives[d.id] = p.life
    const prev = before[d.id]
    const out = mood === 'done' || mood === 'failed'
    after[d.id] = { mood, finishedAt: out ? (prev?.finishedAt ?? d.finishedAt ?? now) : undefined }
    if (!prev || prev.mood === mood) return
    if (out) clockedOut.push(d.id)
    const who = `#${d.no} ${d.name}`
    if (mood === 'slacking') $.ui.toast(`${who} is slacking (no sign of life for 5 min)`)
    if (mood === 'done') $.ui.toast(`${who} clocked out: ${oneLine(d.label)}`)
    if (mood === 'failed') $.ui.toast(`${who} failed: ${oneLine(d.label)}`)
    if (out) void $.audio.play({ asset: CHIME }).catch(() => {})
  })
  await update($, seen, () => after)
  await update($, life, () => nextLives)
  // Opened as a working cubicle is not read as a finished one.
  if (clockedOut.length) await update($, expanded, x => x.filter(id => !clockedOut.includes(id)))
  const fresh = list.filter(d => !isMock(d.id))
  const jobs = await read($, hired)
  if (fresh.some(d => !jobs[d.id])) await update($, hired, h => ({ ...Object.fromEntries(fresh.map(d => [d.id, { no: d.no!, at: d.hiredAt ?? d.startTime }])), ...h }))
  const endOf = (d: Desk) => after[d.id]?.finishedAt ?? 0
  const done = fresh.filter(isOut).sort((x, y) => endOf(y) - endOf(x))
  const old = done.slice(RECENT + EARLIER).map(d => d.id)
  if (old.length) await dismiss($, old)
  if (done.length) {
    const keep = done.slice(0, RECENT + EARLIER)
    await update($, kept, () => Object.fromEntries(keep.map(d => [d.id, d])))
    const have = await read($, reports)
    for (const d of keep.filter(d => have[d.id] === undefined)) {
      const text = await reportOf($, d.id).catch(() => '')
      await update($, reports, t => ({ ...t, [d.id]: text }))
    }
  }
  // Drop in-flight calls of agents that are gone or finished, should a call never have settled.
  const live = new Set(list.filter(d => d.status === 'running' || d.status === 'waiting' || d.status === 'pending').map(d => d.id))
  await update($, inflight, f => Object.fromEntries(Object.entries(f).filter(([id]) => live.has(id))))
}

export const register: Register = on => {
  let timer: Timer | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'office', description: 'Open the office: every agent in a numbered cubicle' })
    await $.command.register({ name: 'office-demo', description: 'Toggle mock agents in the office' })
    await $.command.register({ name: 'office-clear', description: 'Remove finished cubicles from the office' })
    await $.command.register({ name: 'agentlist', description: 'Fold or unfold the agent list under the prompt' })
    timer?.cancel()
    timer = $.clock.every(5000, async () => {
      await update($, tick, n => n + 1)
      await check($).catch(() => {})
    })
    return next(e)
  })

  on('command.run', { command: 'office' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Office', focus: true })
    await check($)
    return { text: 'Office opened.' }
  })

  on('command.run', { command: 'office-demo' }, async $ => {
    const isOn = !(await read($, demo))
    await update($, demo, () => isOn)
    await update($, cleared, c => c.filter(id => !isMock(id)))
    await update($, opened, o => o.filter(id => !isMock(id)))
    await update($, expanded, x => x.filter(id => !isMock(id)))
    await $.ui.open({ id: PANE, title: 'Office', focus: true })
    await check($)
    return { text: isOn ? 'Mock agents on. Run /office-demo again to remove them.' : 'Mock agents off.' }
  })

  on('command.run', { command: 'office-clear' }, async $ => {
    const out = await dismissDone($)
    return { text: out.length ? `Cleared ${out.length} finished cubicle${out.length === 1 ? '' : 's'}.` : 'No finished cubicles to clear.' }
  })

  on('command.run', { command: 'agentlist' }, async $ => {
    const isOpen = !(await read($, rowsOpen))
    await update($, rowsOpen, () => isOpen)
    return { text: isOpen ? 'Agent list unfolded. /agentlist folds it.' : 'Agent list folded. /agentlist unfolds it.' }
  })

  // Folded: the first row speaks for all, the rest hidden. shortcut: counts rows incl. finished undrawn ones; filter by status if the number looks high.
  on('ui.render', { component: 'AgentRow' }, async ($, e, next) => {
    // The app's Background tasks list stays whole.
    if (e.surface !== 'terminal' || (await read($, rowsOpen))) return next(e)
    const n = e.props.rowIds.length
    return e.props.rowIds[0] === e.props.id
      ? next({ ...e, props: { ...e.props, body: `${n} agent${n === 1 ? '' : 's'} · /agentlist to unfold`, isHidden: false } })
      : next({ ...e, props: { ...e.props, isHidden: true } })
  })

  // The full prompt, for the detail view.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    const id = r.agentId
    if (id) await update($, tasks, t => ({ ...Object.fromEntries(Object.entries(t).slice(-100)), [id]: e.prompt.slice(0, 20000) })).catch(() => {})
    return r
  }).catch(($, e, next) => next(e)) // never in the way of the spawn

  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    const key = e.tool_use_id || `${e.tool}-${Math.random()}`
    // The office opens whenever an agent starts; no focus arg so the prompt keeps it; unasked panes only show from 144 columns.
    if (e.tool === 'Agent') await $.ui.open({ id: PANE, title: 'Office' }).catch(() => {})
    if (id) {
      const call: Call = { tool: e.tool, detail: detailOf(e), at: await $.clock.now(), id: e.tool_use_id }
      await update($, activity, a => ({ ...a, [id]: { log: [...(a[id]?.log ?? []), call].slice(-20), count: (a[id]?.count ?? 0) + 1 } }))
      await update($, inflight, f => ({ ...f, [id]: { ...f[id], [key]: call } }))
    }
    try {
      return await next(e)
    } finally {
      // Done (or failed): the call's end counts as a sign of life too.
      if (id) {
        const at = await $.clock.now()
        await update($, inflight, f => {
          const { [key]: _, ...rest } = f[id] ?? {}
          return { ...f, [id]: rest }
        })
        await update($, life, l => (l[id] ? { ...l, [id]: { ...l[id], at: Math.max(l[id].at, at) } } : l))
      }
    }
  }).catch(($, e, next) => next(e)) // bookkeeping failing must never block the tool call

  // An agent's turn ending is its clock-out time, should its status flip to finished next.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId) {
      const id = e.agentId
      const at = await $.clock.now()
      await update($, seen, s => ({ ...s, [id]: { mood: s[id]?.mood ?? 'working', finishedAt: at } }))
      // A turn too short for the 5 s check to see it is work too.
      await update($, cleared, c => c.filter(x => x !== id))
      await check($).catch(() => {})
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    // Image and card Buttons draw in the desktop app; elsewhere a cubicle keeps Expand.
    const Image = e.surface === 'desktop' ? $.ui.resolve(e).Image : undefined
    await read($, tick)
    const now = await $.clock.now()
    const list = await desks($, now)
    const known = await read($, seen)
    const lives = await read($, life)
    const pulses = new Map(list.map(d => [d.id, pulse(d, lives[d.id], now)]))
    const open = new Set(await read($, expanded))
    const toggle = (id: string) => update($, expanded, x => (x.includes(id) ? x.filter(i => i !== id) : [...x, id]))
    if (list.length === 0) {
      const n = (await read($, cleared)).filter(id => !isMock(id)).length
      return <Text dimColor>{n ? `Office is empty. ${n} finished agent${n === 1 ? '' : 's'} dismissed; one comes back if it works again.` : 'Office is empty. No agents hired yet. /office-demo shows mock ones.'}</Text>
    }

    const isWidget = e.props.placement === 'widget' // the app's minimized pane: counts only, clicks may not reach it
    const isApp = e.surface !== 'terminal'
    const width = isApp ? e.props.bodyColumns : (e.viewport?.columns ?? 80)
    const cols = Math.max(1, Math.floor(width / 38))
    // Off the terminal the columns share the pane: grow takes up the rounding, shrink the gaps.
    const size = isApp ? { width: `${Math.floor(100 / cols)}%`, minWidth: 0, flexGrow: 1, flexShrink: 1 } : { width: 36 }
    // Only mocks carry their own finishedAt; it moves with their start, the one last told does not.
    const endOf = (d: Desk) => d.finishedAt ?? known[d.id]?.finishedAt ?? d.lastAt
    const cubicle = (d: Desk, isDetail = false) => {
      const { mood, reason } = pulses.get(d.id)!
      const color = mood === 'failed' ? 'error' : mood === 'done' ? 'cyan' : mood === 'working' ? 'success' : mood === 'idle' ? undefined : 'warning'
      const dot = mood === 'failed' ? '✗' : mood === 'done' ? '✓' : mood === 'waiting' ? '◐' : '●'
      const word = reason || (d.status === 'killed' ? 'fired' : mood)
      const finishedAt = endOf(d)
      const out = mood === 'done' || mood === 'failed'
      // label falls back to description when there is no progress summary: then there is nothing to say.
      const doing = mood !== 'done' && d.label !== d.name && d.label !== d.description ? oneLine(d.label) : ''
      const isOpen = !Image && open.has(d.id)
      const facts = [
        <Box flexDirection="row"><Text bold>#{d.no} </Text><Text bold>{d.name}</Text></Box>,
        <Text color={color}>{dot} {word}</Text>,
        <Text>in {hhmm(d.startTime)}{out ? ` out ${hhmm(finishedAt)}` : ''}</Text>,
        <Text>on the clock {ago((out ? finishedAt : now) - d.startTime)}</Text>,
        <Text dimColor>{d.costIsEstimate ? '≈' : ''}{usd(d.cost)}</Text>,
      ]
      if (Image && !isDetail) return (
        <Box key={d.id} flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} hover={{ backgroundColor: 'userMessageBackground' }} {...size}>
          <Button key={`open-${d.id}`} plain label={`Open #${d.no} ${d.name}, ${word}`} onPress={() => update($, viewing, () => ({ id: d.id }))}>
            <Box flexDirection="column">
              {facts}
              {doing ? <Text dimColor wrap="truncate-end">{doing}</Text> : null}
              <Text dimColor>Open ›</Text>
            </Box>
          </Button>
        </Box>
      )
      if (isDetail) return <Box flexDirection="column">{facts}</Box>
      return (
        <Box key={d.id} flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} {...size}>
          {facts}
          {isOpen ? null : doing ? <Text dimColor wrap="truncate-end">{doing}</Text> : null}
          {isOpen && d.description && d.description !== d.name ? <Text>task: {d.description}</Text> : null}
          {isOpen && d.label !== d.name && d.label !== d.description ? <Text dimColor>{d.label}</Text> : null}
          {isOpen ? <Text bold>{d.calls} tool call{d.calls === 1 ? '' : 's'}{d.log.length ? ', recent:' : ''}</Text> : null}
          {isOpen ? d.log.map((c, i) => <Text key={`call-${d.id}-${i}`} dimColor wrap="truncate-end">{hhmm(c.at)} {c.tool} {c.detail}</Text>) : null}
          <Box flexDirection="row" gap={isApp ? 1 : 2}>
            {/* no arrows in the app: specks in its font */}
            <Button key={`expand-${d.id}`} dimColor onPress={() => toggle(d.id)}>{(isApp ? '' : isOpen ? '▴ ' : '▾ ') + (isOpen ? 'Collapse' : 'Expand')}</Button>
          </Box>
        </Box>
      )
    }

    const markRead = (id: string) => update($, opened, o => (o.includes(id) ? o : [...o, id]))
    const seeing: Viewing | null = Image && !isWidget ? await read($, viewing) : null
    const desk = list.find(d => d.id === seeing?.id)
    if (Image && seeing && desk) {
      const go = (v: Viewing | null) => update($, viewing, () => v)
      const dig = await readDigest($, desk).catch((x): Digest => ({ ...blank(desk.id), error: String(x) }))
      const shots = await shotsOf($, desk, dig)
      const caption = (s: Shot) => `${s.name}${s.at ? ` · ${hhmm(s.at)}` : ''}`
      const large = shots.find(s => s.key === seeing.shot)
      if (large) {
        const p = await picture($, large, true)
        const columns = Math.max(1, Math.min(255, Math.floor(e.props.bodyColumns) - 1))
        return (
          <Box flexDirection="column" gap={1}>
            <Box flexDirection="row"><Button key="back" onPress={() => go({ ...seeing, shot: undefined })}>‹ Back to #{desk.no}</Button></Box>
            {/* a cell is about 0.44 as wide as it is tall */}
            {p ? <Image source={p} columns={columns} rows={Math.max(1, Math.min(255, Math.ceil(columns * ratio(p) * 0.44)))} alt={large.name} />
              : <Text dimColor>This picture could not be drawn.</Text>}
            <Text dimColor>{caption(large)}</Text>
          </Box>
        )
      }
      const task = (DEMO[desk.id]?.task ?? (await read($, tasks))[desk.id] ?? desk.description ?? desk.name).trim()
      const isLong = task.length > 280
      const thumbs = (await Promise.all(shots.map(async s => ({ s, p: await picture($, s, false) })))).flatMap(({ s, p }) => (p ? [{ s, p }] : []))
      const ended = isOut(desk)
      const report = dig.report || (ended ? dig.said : '')
      const busy = new Set(desk.running.map(c => c.id))
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" justifyContent="space-between">
            <Button key="back" onPress={async () => { if (ended) await markRead(desk.id); await go(null) }}>‹ Back</Button>
            {ended ? <Button key={`dismiss-${desk.id}`} dimColor onPress={async () => { await dismiss($, [desk.id]); await go(null) }}>✕ Dismiss</Button> : null}
          </Box>
          {cubicle(desk, true)}
          <Box flexDirection="column">
            <Text bold>Task</Text>
            <Text>{isLong && !seeing.isAll ? `${task.slice(0, 280)}…` : task}</Text>
            {isLong ? <Box flexDirection="row"><Button key="task-all" dimColor onPress={() => go({ ...seeing, isAll: !seeing.isAll })}>{seeing.isAll ? 'Show less' : 'Show all'}</Button></Box> : null}
          </Box>
          {dig.error ? <Text dimColor>Its conversation cannot be read: {dig.error}</Text> : null}
          {report ? <Box flexDirection="column"><Text bold>{ended ? 'Final report' : 'Report'}</Text><Text>{report.slice(0, 6000)}</Text></Box>
            : dig.said ? <Box flexDirection="column"><Text bold>Latest</Text><Text>{dig.said.slice(0, 1500)}</Text></Box> : null}
          {thumbs.length ? (
            <Box flexDirection="column">
              <Text bold>Pictures</Text>
              <Box flexDirection="row" flexWrap="wrap" gap={1}>
                {thumbs.map(({ s, p }) => (
                  <Button key={`shot-${s.key}`} plain label={`Show ${s.name} large`} onPress={() => go({ ...seeing, shot: s.key })}>
                    <Box flexDirection="column" width={24}>
                      <Image source={p} columns={24} rows={7} alt={s.name} />
                      <Text dimColor wrap="truncate-end">{caption(s)}</Text>
                    </Box>
                  </Button>
                ))}
              </Box>
            </Box>
          ) : null}
          <Box flexDirection="column">
            <Text bold>{desk.calls} tool call{desk.calls === 1 ? '' : 's'}{desk.log.length ? ', newest first' : ''}</Text>
            {desk.log.toReversed().map((c, i) => {
              const isFailed = !!c.id && dig.failed.has(c.id)
              return (
                <Text key={`act-${i}`} color={isFailed ? 'error' : undefined} dimColor={!isFailed} wrap="truncate-end">
                  {hhmm(c.at)} {isFailed ? '✗ ' : ''}{c.tool} {(c.id && dig.targets.get(c.id)) || c.detail}{c.id && busy.has(c.id) ? ' (running)' : ''}
                </Text>
              )
            })}
          </Box>
        </Box>
      )
    }

    const total = list.reduce((n, d) => n + d.cost, 0)
    const count = (...moods: Mood[]) => list.filter(d => moods.includes(pulses.get(d.id)!.mood)).length
    const readIds = new Set(await read($, opened))
    const texts = await read($, reports)
    const finished = list.filter(isOut).sort((x, y) => endOf(y) - endOf(x))
    // A failure stays in sight, however old, until it was opened and closed again.
    const isInSight = (d: Desk, i: number) => i < RECENT || (pulses.get(d.id)!.mood === 'failed' && (!readIds.has(d.id) || open.has(d.id)))
    const earlier = finished.filter((d, i) => !isInSight(d, i)).slice(0, EARLIER)
    const isEarlierOpen = await read($, earlierOpen)
    const readOut = finished.filter(d => readIds.has(d.id)).map(d => d.id)
    // Two lines: who, when, how long, what it cost; then what it did, in its own words.
    const entry = (d: Desk) => {
      const isFailed = pulses.get(d.id)!.mood === 'failed'
      const isRead = readIds.has(d.id)
      const isOpen = !Image && open.has(d.id)
      const report = DEMO[d.id]?.report ?? texts[d.id] ?? ''
      const did = headline(report) || oneLine(d.label)
      const color = isFailed ? 'error' : isRead ? undefined : 'cyan'
      const lines = [
        <Text wrap="truncate-end">
          <Text color={color} dimColor={isRead}>{isFailed ? '✗' : '✓'} </Text><Text bold={!isRead} dimColor={isRead} color={isFailed ? 'error' : undefined}>#{d.no} {d.name}</Text>
          <Text dimColor>{isFailed ? ` · ${d.status === 'killed' ? 'fired' : 'failed'}` : ''} · out {hhmm(endOf(d))} · {short(endOf(d) - d.startTime)} · {d.costIsEstimate ? '≈' : ''}{usd(d.cost)}</Text>
        </Text>,
        isOpen ? null : <Text dimColor={isRead} wrap="truncate-end">{'  '}{did}</Text>,
      ]
      if (Image) return (
        <Box key={d.id} flexDirection="column" paddingX={1} hover={{ backgroundColor: 'userMessageBackground' }}>
          <Button key={`open-${d.id}`} plain label={`Open #${d.no} ${d.name}: ${did}`} onPress={async () => { await markRead(d.id); await update($, viewing, () => ({ id: d.id })) }}>
            <Box flexDirection="column">{lines}</Box>
          </Button>
        </Box>
      )
      return (
        <Box key={d.id} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Box flexShrink={1} minWidth={0}>{lines[0]}</Box>
            <Box flexShrink={0}><Button key={`expand-${d.id}`} dimColor onPress={async () => { await markRead(d.id); await toggle(d.id) }}>{isOpen ? 'Less' : 'More'}</Button></Box>
          </Box>
          {lines[1]}
          {isOpen ? (
            <Box flexDirection="column" paddingLeft={2}>
              <Text maxLines={15}>{plainLines(report).join('\n') || d.label}</Text>
              <Box flexDirection="row"><Button key={`dismiss-${d.id}`} dimColor onPress={() => dismiss($, [d.id])}>✕ Dismiss</Button></Box>
            </Box>
          ) : null}
        </Box>
      )
    }
    const rows: Desk[][] = []
    list.filter(d => !isOut(d)).forEach((d, i) => (i % cols ? rows[rows.length - 1]?.push(d) : rows.push([d])))
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row">
          {/* one inline Text: a <>…</> fragment is a column Box and stacked " · " over "3 done" */}
          <Text>
            <Text bold>office</Text>
            <Text dimColor> · </Text><Text color="success">{count('working', 'waiting', 'slacking')} at work</Text>
            {count('done') ? <Text dimColor> · </Text> : null}{count('done') ? <Text color="cyan">{count('done')} done</Text> : null}
            {count('failed') ? <Text dimColor> · </Text> : null}{count('failed') ? <Text color="error">{count('failed')} failed</Text> : null}
            <Text dimColor> · </Text><Text>total {list.some(d => d.costIsEstimate) ? '≈' : ''}{usd(total)}</Text>
          </Text>
        </Box>
        {isWidget ? null : rows.map((r, i) => (
          <Box key={`row-${i}`} flexDirection="row" gap={1}>
            {r.map(d => cubicle(d))}
            {/* empty seats keep a short last row on the same columns */}
            {isApp ? Array.from({ length: cols - r.length }, (_, k) => <Box key={`seat-${k}`} {...size} />) : null}
          </Box>
        ))}
        {finished.length && !isWidget ? (
          <Box flexDirection="column">
            <Box flexDirection="row" justifyContent="space-between">
              <Text bold>Clocked out</Text>
              {readOut.length ? <Button key="clear-read" dimColor onPress={() => dismiss($, readOut)}>Clear read ({String(readOut.length)})</Button> : null}
            </Box>
            {finished.filter(isInSight).map(entry)}
            {earlier.length ? <Box flexDirection="row"><Button key="earlier" dimColor onPress={() => update($, earlierOpen, x => !x)}>{isEarlierOpen ? `Hide ${earlier.length} earlier` : `${earlier.length} earlier`}</Button></Box> : null}
            {isEarlierOpen ? earlier.map(entry) : null}
          </Box>
        ) : null}
      </Box>
    )
  })
}
