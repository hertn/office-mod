import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { AgentInfo } from 'claude-code'

const PANE = {
  plugin: 'office',
  component: 'Pane',
  requestId: 'office',
  props: { title: 'Office', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const agent = (id: string, startTime: number, more: Partial<AgentInfo>): AgentInfo => ({
  id, description: id, type: 'general-purpose', status: 'running', kind: 'local_agent', taskStatus: 'running',
  label: 'busy', startTime, cwd: '/', model: 'claude-sonnet-5-5', tokenCount: 1000, tokenSamples: [], hasRow: true, ...more,
})

test('no status line, clocked-out cubicle, one toast per transition', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  let agents: AgentInfo[] = [
    agent('a1', now - 60000, { name: 'worker', lastRequest: { at: now - 1000 } as AgentInfo['lastRequest'] }),
    agent('a2', now - 7 * 60000, { name: 'loafer', lastRequest: { at: now - 6 * 60000 } as AgentInfo['lastRequest'] }),
    agent('a3', now - 40000, { name: 'writer', cost: { usd: 0.42 } }),
  ]
  const statuses: (string | undefined)[] = []
  const toasts: string[] = []
  on('agent.list', () => ({ value: agents }))
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  on('audio.play', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'office' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5000)
  expect(toasts.length).toBe(0) // first sight is not a transition

  // a3 finishes: its turn ends, then its status flips.
  agents = agents.map(a => (a.id === 'a3' ? { ...a, status: 'completed', taskStatus: 'completed', label: 'Wrote the README.' } : a))
  await clock.advance(5000)
  await clock.advance(5000)
  expect(toasts).toEqual(['#3 writer clocked out: Wrote the README.'])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: / out / }))?.text).toMatch(/^in \d\d:\d\d out \d\d:\d\d$/)
    expect((await ui.find({ type: 'Text', text: /^in / }))?.text).toMatch(/^in \d\d:\d\d/)
    expect((await ui.find({ type: 'Text', text: /\$0\.42/ }))?.text).toBe('$0.42')
    expect((await ui.find({ type: 'Text', text: /^✓ done$/ }))?.text).toBe('✓ done')
    expect((await ui.find({ type: 'Text', text: /^total / }))?.text).toMatch(/^total ≈\$/)
    expect((await ui.find({ type: 'Text', text: /^1 done$/ }))?.text).toBe('1 done')
    expect(await ui.find({ type: 'Text', text: /failed/ })).toBe(undefined) // zero counts dropped
    expect(await ui.find({ type: 'Text', text: /Wrote the README/ })).toBe(undefined) // done: no doing-now line
    await ui.unmount()
  }

  agents = []
  await clock.advance(5000)
  expect(statuses).toEqual([]) // the Office pane shows counts; no line under the prompt
})

test('cubicle shows the progress summary, never tool commands', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let label = 'coder'
  on('agent.list', () => ({ value: [agent('a1', 0, { name: 'coder', description: 'coder', label })] }))
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: 'Bash', command: 'ssh mini ls', agentId: 'a1' })
  await clock.advance(1000)
  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /ssh|Bash|calls|tok/ })).toBe(undefined)
  expect((await ui.find({ type: 'Text', text: /^● / }))?.text).toBe('● working')
  expect((await ui.find({ type: 'Text', text: /^on the clock/ }))?.text).toBe('on the clock 2s')
  expect((await ui.find({ type: 'Text', text: /^coder$/ }))?.text).toBe('coder') // title only, no summary line
  expect(await ui.findAll({ type: 'Text', text: /^coder$/ })).toHaveLength(1)
  await ui.unmount()
  label = 'Reading camera firmware\nnext step'
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /next step/ }))?.text).toBe('next step')
  await ui.unmount()
})

const MIN = 60 * 1000
const harness = (on: Parameters<TestBody>[1], list: () => AgentInfo[]) => {
  const toasts: string[] = []
  on('agent.list', () => ({ value: list() }))
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  on('audio.play', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'office' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { toasts }
}

test('a long tool call in flight is not slacking', async ($, on) => {
  const clock = mock.clock(on, { now: MIN })
  const { toasts } = harness(on, () => [agent('a1', 0, { name: 'tester', tokenSamples: [1000, 1000] })])
  let finish = () => {}
  on('tool.call', () => new Promise(resolve => { finish = () => resolve({ result: {} }) }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const call = $.tool.call({ tool: 'Bash', command: 'npm test', agentId: 'a1' })
  await clock.advance(12 * MIN)
  expect(toasts).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^● / }))?.text).toBe('● working')
  await ui.unmount()
  finish()
  await call
  // Once the call ends with nothing else moving, the 5 min clock starts from its end.
  await clock.advance(4 * MIN)
  expect(toasts).toEqual([])
  await clock.advance(2 * MIN)
  expect(toasts).toEqual(['#1 tester is slacking (no sign of life for 5 min)'])
})

test('rising tokens are not slacking', async ($, on) => {
  const clock = mock.clock(on, { now: MIN })
  let tokens = 1000
  const { toasts } = harness(on, () => {
    tokens += 50
    return [agent('a1', 0, { name: 'writer', tokenCount: tokens, tokenSamples: [tokens - 50, tokens] })]
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(20 * MIN)
  expect(toasts).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^● / }))?.text).toBe('● working')
  await ui.unmount()
})

test('5+ minutes with no sign of life is slacking; waiting never is', async ($, on) => {
  const clock = mock.clock(on, { now: MIN })
  const { toasts } = harness(on, () => [
    agent('a1', MIN, { name: 'loafer', tokenSamples: [1000, 1000], lastRequest: { at: MIN } as AgentInfo['lastRequest'] }),
    agent('a2', MIN, { name: 'boss', status: 'waiting', tokenSamples: [1000, 1000] }),
  ])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(4 * MIN)
  expect(toasts).toEqual([])
  await clock.advance(2 * MIN)
  expect(toasts).toEqual(['#1 loafer is slacking (no sign of life for 5 min)'])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /SLACKING/ }))?.text).toBe('● SLACKING · quiet 6m')
  expect((await ui.find({ type: 'Text', text: /waiting$/ }))?.text).toBe('◐ waiting')
  await ui.unmount()
})

test('agent list under the prompt folds to one row; /agentlist unfolds it', async ($, on) => {
  const seenProps: Record<string, { body?: string; isHidden: boolean }> = {}
  on('command.register', () => ({ value: { command: 'agentlist' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] }))
  on('ui.render', { component: 'AgentRow' }, async (_, e, next) => { seenProps[e.props.id] = e.props; return next(e) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const row = (id: string) => ({ plugin: 'office', surface: 'terminal', component: 'AgentRow', requestId: id,
    props: { ...agent(id, 0, {}), rowIds: ['a1', 'a2', 'a3'], isHidden: false } }) as const
  for (const id of ['a1', 'a2']) await (await $.ui.mount(row(id))).unmount()
  expect(seenProps.a1).toMatchObject({ body: '3 agents · /agentlist to unfold', isHidden: false })
  expect(seenProps.a2.isHidden).toBe(true)
  await $.command.run({ command: 'agentlist', args: '' })
  await (await $.ui.mount(row('a2'))).unmount()
  expect(seenProps.a2.isHidden).toBe(false)
})

test('finished cubicles stay after the engine drops them; /office-clear removes only finished ones', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  let agents: AgentInfo[] = [
    agent('a1', now - 60000, { name: 'worker', lastRequest: { at: now - 1000 } as AgentInfo['lastRequest'] }),
    agent('a2', now - 50000, { name: 'writer', status: 'completed', taskStatus: 'completed' }),
  ]
  harness(on, () => agents)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  agents = agents.filter(a => a.id !== 'a2') // engine forgets the finished agent
  await clock.advance(5000)
  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: 'writer' }))?.text).toBe('writer')
  await ui.unmount()
  expect((await $.command.run({ command: 'office-clear', args: '' })).text).toBe('Cleared 1 finished cubicle.')
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'writer' })).toBe(undefined)
  expect((await ui.find({ type: 'Text', text: 'worker' }))?.text).toBe('worker')
  await ui.unmount()
})

test('a done cubicle has a Dismiss button that removes only it', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  const agents: AgentInfo[] = [
    agent('a1', now - 60000, { name: 'worker', lastRequest: { at: now - 1000 } as AgentInfo['lastRequest'] }),
    agent('a2', now - 50000, { name: 'writer', status: 'completed', taskStatus: 'completed' }),
  ]
  harness(on, () => agents)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', key: 'dismiss-a1' })).toBeUndefined() // working: no button
  await ui.press({ key: 'dismiss-a2' })
  await ui.unmount()
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: 'writer' })).toBeUndefined()
  expect((await after.find({ type: 'Text', text: 'worker' }))?.text).toBe('worker')
  await after.unmount()
})

test('Dismiss all done removes every finished cubicle and only shows when one is out', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  const agents: AgentInfo[] = [
    agent('a1', now - 60000, { name: 'worker', lastRequest: { at: now - 1000 } as AgentInfo['lastRequest'] }),
    agent('a2', now - 50000, { name: 'writer', status: 'completed', taskStatus: 'completed' }),
    agent('a3', now - 40000, { name: 'tester', status: 'failed', taskStatus: 'failed' }),
  ]
  harness(on, () => agents)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Button', key: 'dismiss-all' }))?.text).toBe('✕ Dismiss all done (2)')
  await ui.press({ key: 'dismiss-all' })
  await ui.unmount()
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: 'writer' })).toBeUndefined()
  expect(await after.find({ type: 'Text', text: 'tester' })).toBeUndefined()
  expect((await after.find({ type: 'Text', text: 'worker' }))?.text).toBe('worker')
  expect(await after.find({ type: 'Button', key: 'dismiss-all' })).toBeUndefined()
  await after.unmount()
})

test('header is one line at 75 columns: counts joined, Dismiss all on the same row', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  const agents: AgentInfo[] = [
    agent('a1', now - 60000, { name: 'worker', lastRequest: { at: now - 1000 } as AgentInfo['lastRequest'] }),
    ...['d1', 'd2', 'd3'].map(id => agent(id, now - 50000, { name: id, status: 'completed', taskStatus: 'completed' })),
  ]
  harness(on, () => agents)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 75 }, surface: 'terminal' })
  // the header row holds exactly two things: the one-line counts Text and the button
  const row = (await ui.drawn()).children?.[0] as { children?: { type: string }[] }
  expect(row.children?.map(c => c.type)).toEqual(['Text', 'Button'])
  expect(await ui.find({ type: 'Text', text: /^office · 1 at work · 3 done · total / })).toBeDefined()
  expect((await ui.find({ type: 'Button', key: 'dismiss-all' }))?.text).toBe('✕ Dismiss all done (3)')
  await ui.unmount()
})

test('Expand shows full task, full progress and recent tool calls; Collapse hides them', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  const long = 'Step one of a very long progress line that would never fit in thirty six columns of cubicle\nnow step two'
  harness(on, () => [agent('a1', now - 60000, { name: 'coder', description: 'Port the film sim to the X-T3', label: long })])
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  for (let i = 0; i < 25; i++) await $.tool.call({ tool: 'Read', file_path: `/src/f${i}.c`, agentId: 'a1' })
  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^task:/ })).toBeUndefined()
  await ui.press({ key: 'expand-a1' })
  await ui.unmount()
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' }) // state survives a re-render
  expect((await ui.find({ type: 'Text', text: /^task:/ }))?.text).toBe('task: Port the film sim to the X-T3')
  expect((await ui.find({ type: 'Text', text: /^Step one/ }))?.text).toBe(long)
  expect((await ui.find({ type: 'Text', text: /tool calls/ }))?.text).toBe('25 tool calls, recent:')
  expect(await ui.findAll({ type: 'Text', text: / Read f\d+\.c$/ })).toHaveLength(20)
  expect((await ui.find({ type: 'Button', key: 'expand-a1' }))?.text).toBe('▴ Collapse')
  await ui.press({ key: 'expand-a1' })
  await ui.unmount()
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^task:/ })).toBeUndefined()
  await ui.unmount()
})

test('cubicles per row: the pane body off the terminal, the viewport on it; a widget shows counts only', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  const agents = ['a1', 'a2', 'a3', 'a4'].map((id, i) => agent(id, now - 60000 + i, i ? {} : { status: 'completed', taskStatus: 'completed' }))
  on('agent.list', () => ({ value: agents }))
  const viewport = { columns: 200, rows: 50 }
  type Node = { children?: Node[] }
  // The header is the first child, the rows of cubicles the rest.
  const perRow = async (surface: 'terminal' | 'desktop', bodyColumns: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, viewport, surface })
    const rows = ((await ui.drawn()) as Node).children?.slice(1).map(r => r.children?.length)
    await ui.unmount()
    return rows
  }
  expect(await perRow('desktop', 40)).toEqual([1, 1, 1, 1])
  expect(await perRow('desktop', 80)).toEqual([2, 2])
  expect(await perRow('terminal', 40)).toEqual([4])

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 40, placement: 'widget' }, viewport, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^office · 3 at work · 1 done · total / })).toBeDefined()
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  expect(await ui.find({ type: 'Text', text: /^on the clock/ })).toBe(undefined)
  await ui.unmount()
})

test('the agent list stays whole on desktop', async ($, on) => {
  const seenProps: Record<string, { body?: string; isHidden: boolean }> = {}
  on('ui.render', { component: 'AgentRow' }, async (_, e, next) => { seenProps[e.props.id] = e.props; return next(e) })
  for (const id of ['a1', 'a2']) {
    const ui = await $.ui.mount({ plugin: 'office', surface: 'desktop', component: 'AgentRow', requestId: id,
      props: { ...agent(id, 0, {}), rowIds: ['a1', 'a2'], isHidden: false } })
    await ui.unmount()
    expect(seenProps[id]?.isHidden).toBe(false)
    expect(seenProps[id]?.body).toBe(undefined)
  }
})
