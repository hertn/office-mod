import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface as $, Register, Timer } from 'claude-code'

import type { Activity, Call, Desk, Life, Mood, Seen } from '../types'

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

const isOut = (d: Desk) => [d.status, d.taskStatus].some(s => s === 'completed' || s === 'failed' || s === 'killed')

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
  { id: 'm2', name: 'Build menu bar app', type: 'general-purpose', model: 'claude-opus-5-5', status: 'running', taskStatus: 'running',
    label: 'Compiling Swift package, fixing NSStatusItem length on macOS 27', startTime: now - 18 * MIN, tokens: 61000, lastAt: now - 8000, calls: 42,
    log: [{ tool: 'Edit', detail: 'StatusItem.swift', at: now - 70000 }, { tool: 'Read', detail: 'Package.swift', at: now - 40000 },
      { tool: 'Bash', detail: 'swift build -c release 2>&1 | ', at: now - 8000 }], cost: 1.27, costIsEstimate: true,
    samples: [58000, 58900, 59800, 61000], running: [], reqAt: now - 6000 },
  { id: 'm3', name: 'Review login form', type: 'agent-skills:code-reviewer', model: 'claude-sonnet-5-5', status: 'running', taskStatus: 'running',
    label: 'Waiting on nothing in particular', startTime: now - 12 * MIN, tokens: 9000, lastAt: now - 6 * MIN, calls: 3,
    log: [{ tool: 'Read', detail: 'LoginForm.tsx', at: now - 6 * MIN }], cost: 0.06, costIsEstimate: false,
    samples: [9000, 9000, 9000], running: [], reqAt: now - 6 * MIN },
  { id: 'm4', name: 'Find flaky test cause', type: 'Explore', model: 'claude-haiku-5-5', status: 'failed', taskStatus: 'failed',
    label: 'Search returned nothing usable', startTime: now - 9 * MIN, tokens: 4000, lastAt: now - 7 * MIN, calls: 2,
    log: [{ tool: 'WebSearch', detail: 'jest timeout flaky', at: now - 7 * MIN }], cost: 0.01, costIsEstimate: false, finishedAt: now - 7 * MIN,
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
]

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
  if ([d.status, d.taskStatus].some(s => s === 'failed' || s === 'killed')) return { mood: 'failed', reason: '', life }
  if (d.status === 'completed' || d.taskStatus === 'completed') return { mood: 'done', reason: '', life }
  if (d.status === 'waiting') return { mood: 'waiting', reason: '', life }
  if (d.status === 'pending') return { mood: 'working', reason: '', life }
  if (d.status !== 'running') return { mood: 'idle', reason: '', life }
  if (call || rose || (d.reqAt !== undefined && now - d.reqAt < SLACK_MS)) return { mood: 'working', reason: '', life }
  if (now - at >= SLACK_MS) return { mood: 'slacking', reason: `SLACKING · quiet ${short(now - at)}`, life }
  return { mood: 'working', reason: '', life }
}

// Short detail of a call: the Bash command's start, a file's basename, else the first string argument.
const detailOf = (e: object) => {
  const a = e as Record<string, unknown>
  const file = [a.file_path, a.notebook_path, a.path].find(v => typeof v === 'string') as string | undefined
  const text = file?.split('/').pop() ?? [a.command, a.pattern, a.url, a.query, a.description, a.prompt].find(v => typeof v === 'string')
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').slice(0, 30) : ''
}

async function desks($: $, now: number): Promise<Desk[]> {
  const acts = await read($, activity)
  const busy = await read($, inflight)
  const real: Desk[] = (await $.agent.list()).map(a => ({
    id: a.id, name: a.name ?? a.description, description: a.description, type: a.type, model: a.model, status: a.status, taskStatus: a.taskStatus,
    label: a.label, startTime: a.startTime, tokens: a.tokenCount, log: acts[a.id]?.log ?? [],
    lastAt: acts[a.id]?.log.at(-1)?.at ?? a.startTime, calls: acts[a.id]?.count ?? 0,
    cost: a.cost?.usd ?? estimate(a), costIsEstimate: !a.cost,
    samples: a.tokenSamples, running: Object.values(busy[a.id] ?? {}), reqAt: a.lastRequest?.at,
  }))
  const ids = new Set(real.map(d => d.id))
  const gone = Object.values(await read($, kept)).filter(d => !ids.has(d.id))
  const hidden = new Set(await read($, cleared))
  // Numbered by hire time, so a cubicle keeps its number.
  return [...real, ...gone, ...((await read($, demo)) ? mocks(now) : [])]
    .filter(d => !(hidden.has(d.id) && isOut(d)))
    .sort((x, y) => x.startTime - y.startTime)
}

// Hides finished cubicles until their agent works again: /office-clear and each cubicle's Dismiss.
async function dismiss($: $, out: string[]) {
  await update($, cleared, c => [...new Set([...c, ...out])])
  await update($, kept, k => Object.fromEntries(Object.entries(k).filter(([id]) => !out.includes(id))))
}

// /office-clear and the pane's "Dismiss all done" button.
async function dismissDone($: $) {
  const out = (await desks($, await $.clock.now())).filter(isOut).map(d => d.id)
  await dismiss($, out)
  return out
}

// Runs on every tick: clock-out times, and a toast (and chime) on each transition.
async function check($: $) {
  const now = await $.clock.now()
  const list = await desks($, now)
  const before = await read($, seen)
  const lives = await read($, life)
  const after: Record<string, Seen> = {}
  const nextLives: Record<string, Life> = {}
  list.forEach((d, i) => {
    const p = pulse(d, lives[d.id], now)
    const mood = p.mood
    nextLives[d.id] = p.life
    const prev = before[d.id]
    const out = mood === 'done' || mood === 'failed'
    after[d.id] = { mood, finishedAt: out ? (prev?.finishedAt ?? d.finishedAt ?? now) : undefined }
    if (!prev || prev.mood === mood) return
    const who = `#${i + 1} ${d.name}`
    if (mood === 'slacking') $.ui.toast(`${who} is slacking (no sign of life for 5 min)`)
    if (mood === 'done') $.ui.toast(`${who} clocked out: ${oneLine(d.label)}`)
    if (mood === 'failed') $.ui.toast(`${who} failed: ${oneLine(d.label)}`)
    if (out) void $.audio.play({ asset: CHIME }).catch(() => {})
  })
  await update($, seen, () => after)
  await update($, life, () => nextLives)
  const fake = new Set(mocks(now).map(m => m.id))
  const done = list.filter(d => isOut(d) && !fake.has(d.id))
  if (done.length) await update($, kept, k => ({ ...k, ...Object.fromEntries(done.map(d => [d.id, d])) }))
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

  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    const key = e.tool_use_id || `${e.tool}-${Math.random()}`
    // The office opens whenever an agent starts; no focus arg so the prompt keeps it; unasked panes only show from 144 columns.
    if (e.tool === 'Agent') await $.ui.open({ id: PANE, title: 'Office' }).catch(() => {})
    if (id) {
      const call: Call = { tool: e.tool, detail: detailOf(e), at: await $.clock.now() }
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
      await check($).catch(() => {})
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    await read($, tick)
    const now = await $.clock.now()
    const list = await desks($, now)
    const known = await read($, seen)
    const lives = await read($, life)
    const pulses = new Map(list.map(d => [d.id, pulse(d, lives[d.id], now)]))
    const open = new Set(await read($, expanded))
    const toggle = (id: string) => update($, expanded, x => (x.includes(id) ? x.filter(i => i !== id) : [...x, id]))
    if (list.length === 0) return <Text dimColor>Office is empty. No agents hired yet. /office-demo shows mock ones.</Text>

    const isWidget = e.props.placement === 'widget' // the app's minimized pane: counts only, clicks may not reach it
    const width = e.surface === 'terminal' ? (e.viewport?.columns ?? 80) : e.props.bodyColumns
    const cols = Math.max(1, Math.floor(width / 38))
    const cubicle = (d: Desk, no: number) => {
      const { mood, reason } = pulses.get(d.id)!
      const color = mood === 'failed' ? 'error' : mood === 'done' ? 'cyan' : mood === 'working' ? 'success' : mood === 'idle' ? undefined : 'warning'
      const dot = mood === 'failed' ? '✗' : mood === 'done' ? '✓' : mood === 'waiting' ? '◐' : '●'
      const word = reason || (d.status === 'killed' ? 'fired' : mood)
      const finishedAt = known[d.id]?.finishedAt ?? d.finishedAt ?? d.lastAt
      const out = mood === 'done' || mood === 'failed'
      // label falls back to description when there is no progress summary: then there is nothing to say.
      const doing = mood !== 'done' && d.label !== d.name && d.label !== d.description ? oneLine(d.label) : ''
      const isOpen = open.has(d.id)
      return (
        <Box key={d.id} flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} width={36}>
          <Box flexDirection="row"><Text bold>#{no} </Text><Text bold>{d.name}</Text></Box>
          <Text color={color}>{dot} {word}</Text>
          <Text>in {hhmm(d.startTime)}{out ? ` out ${hhmm(finishedAt)}` : ''}</Text>
          <Text>on the clock {ago((out ? finishedAt : now) - d.startTime)}</Text>
          <Text dimColor>{d.costIsEstimate ? '≈' : ''}{usd(d.cost)}</Text>
          {isOpen ? null : doing ? <Text dimColor wrap="truncate-end">{doing}</Text> : null}
          {isOpen && d.description && d.description !== d.name ? <Text>task: {d.description}</Text> : null}
          {isOpen && d.label !== d.name && d.label !== d.description ? <Text dimColor>{d.label}</Text> : null}
          {isOpen ? <Text bold>{d.calls} tool call{d.calls === 1 ? '' : 's'}{d.log.length ? ', recent:' : ''}</Text> : null}
          {isOpen ? d.log.map((c, i) => <Text key={`call-${d.id}-${i}`} dimColor wrap="truncate-end">{hhmm(c.at)} {c.tool} {c.detail}</Text>) : null}
          <Box flexDirection="row" gap={2}>
            <Button key={`expand-${d.id}`} dimColor onPress={() => toggle(d.id)}>{isOpen ? '▴ Collapse' : '▾ Expand'}</Button>
            {out ? <Button key={`dismiss-${d.id}`} dimColor onPress={() => dismiss($, [d.id])}>✕ Dismiss</Button> : null}
          </Box>
        </Box>
      )
    }

    const total = list.reduce((n, d) => n + d.cost, 0)
    const count = (...moods: Mood[]) => list.filter(d => moods.includes(pulses.get(d.id)!.mood)).length
    const outCount = list.filter(isOut).length
    const rows: Desk[][] = []
    list.forEach((d, i) => (i % cols ? rows[rows.length - 1]?.push(d) : rows.push([d])))
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" gap={1}>
          {/* one inline Text: a <>…</> fragment is a column Box and stacked " · " over "3 done" */}
          <Text>
            <Text bold>office</Text>
            <Text dimColor> · </Text><Text color="success">{count('working', 'waiting', 'slacking')} at work</Text>
            {count('done') ? <Text dimColor> · </Text> : null}{count('done') ? <Text color="cyan">{count('done')} done</Text> : null}
            {count('failed') ? <Text dimColor> · </Text> : null}{count('failed') ? <Text color="error">{count('failed')} failed</Text> : null}
            <Text dimColor> · </Text><Text>total {list.some(d => d.costIsEstimate) ? '≈' : ''}{usd(total)}</Text>
          </Text>
          {outCount && !isWidget ? <Button key="dismiss-all" dimColor onPress={() => dismissDone($)}>✕ Dismiss all done ({outCount})</Button> : null}
        </Box>
        {isWidget ? null : rows.map((r, i) => (
          <Box key={`row-${i}`} flexDirection="row" gap={1}>{r.map(d => cubicle(d, list.indexOf(d) + 1))}</Box>
        ))}
      </Box>
    )
  })
}
