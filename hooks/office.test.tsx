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
    expect((await ui.find({ type: 'Text', text: / out / }))?.text).toMatch(/^✓ #3 writer · out \d\d:\d\d · \d+s · \$0\.42$/)
    expect((await ui.find({ type: 'Text', text: /^in / }))?.text).toMatch(/^in \d\d:\d\d/)
    expect((await ui.find({ type: 'Text', text: /^total / }))?.text).toMatch(/^total ≈\$/)
    expect((await ui.find({ type: 'Text', text: /^1 done$/ }))?.text).toBe('1 done')
    expect(await ui.find({ type: 'Text', text: /failed/ })).toBe(undefined) // zero counts dropped
    expect(await ui.find({ type: 'Text', text: /^ {2}Wrote the README\.$/ })).toBeDefined() // no report to read: its last label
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
  expect(await ui.find({ type: 'Text', text: /writer/ })).toBeDefined()
  await ui.unmount()
  expect((await $.command.run({ command: 'office-clear', args: '' })).text).toBe('Cleared 1 finished cubicle.')
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /writer/ })).toBe(undefined)
  expect((await ui.find({ type: 'Text', text: 'worker' }))?.text).toBe('worker')
  await ui.unmount()
})

test('an opened clocked-out entry has a Dismiss button that removes only it', async ($, on) => {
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
  await ui.press({ key: 'expand-a2' })
  await ui.unmount()
  const opened = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await opened.press({ key: 'dismiss-a2' })
  await opened.unmount()
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: /writer/ })).toBeUndefined()
  expect((await after.find({ type: 'Text', text: 'worker' }))?.text).toBe('worker')
  await after.unmount()
})

test('Clocked out: newest first below the working ones, five shown, the rest folded, an unopened failure kept in sight', async ($, on) => {
  const clock = mock.clock(on, { now: 100 * 60 * 1000 })
  const run = (id: string, status: AgentInfo['status'], more: Partial<AgentInfo> = {}) => agent(id, clock.now() - 1000, { name: `job-${id}`, status, taskStatus: status as AgentInfo['taskStatus'], ...more })
  let agents: AgentInfo[] = [run('w1', 'running')]
  harness(on, () => agents)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const said = (text: string, toolUses: object[] = []) => ({ role: 'assistant', text, toolUses })
  let reads = 0
  on('session.messages', (_, e) => {
    reads++
    return { value: e.agentId === 'f0' ? { deny: 'gone' }
      : e.agentId === 'd1' ? [said('', [{ tool_use_id: 't', tool: 'SubagentHandback', input: { message: '## Done\n\n- **Moved** the `files` to [here](http://x.y).\n\nSecond line.' } }]), said('bye now folks')]
      : [said(`Finished the work of ${e.agentId}. ${'long '.repeat(2000)}`)] } as never
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  // f0 fails first, then d1 to d7 finish one after another
  for (const id of ['f0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7']) {
    agents = [...agents, run(id, 'running')]
    await clock.advance(5000)
    agents = agents.map(a => (a.id === id ? { ...a, status: id === 'f0' ? 'failed' : 'completed', taskStatus: id === 'f0' ? 'failed' : 'completed', label: `label ${id}` } : a))
    await clock.advance(5000)
  }
  expect(reads).toBe(8) // one read for each, not one for each tick
  const see = async (...keys: string[]) => {
    for (const key of keys) {
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
      await ui.press({ key })
      await ui.unmount()
    }
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
    const labels = (await ui.findAll({ type: 'Button' })).map(b => b.text)
    await ui.unmount()
    return { texts, buttons, labels }
  }
  const expands = (x: { buttons: string[] }) => x.buttons.filter(b => b.startsWith('expand-')).map(b => b.slice(7))
  let now = await see()
  expect(expands(now)).toEqual(['w1', 'd7', 'd6', 'd5', 'd4', 'd3', 'f0'])
  expect(now.labels).toContain('2 earlier')
  expect(now.texts.some(t => t.startsWith('  Finished the work of d7. long'))).toBe(true)
  expect(now.texts).toContain('  label f0') // no report: the last label
  expect(now.buttons).not.toContain('clear-read')
  expect(now.buttons.some(b => b.startsWith('dismiss'))).toBe(false)

  now = await see('earlier')
  expect(expands(now)).toEqual(['w1', 'd7', 'd6', 'd5', 'd4', 'd3', 'f0', 'd2', 'd1'])
  expect(now.texts).toContain('  Moved the files to here.') // its report, handed back, signs off
  now = await see('expand-d1')
  expect(now.texts).toContain('Done\nMoved the files to here.\nSecond line.')
  now = await see('expand-d1', 'earlier', 'expand-f0', 'expand-f0') // f0 opened and closed: read, so it folds
  expect(expands(now)).toEqual(['w1', 'd7', 'd6', 'd5', 'd4', 'd3'])
  expect(now.labels).toContain('3 earlier')
  expect(now.labels).toContain('Clear read (2)')
  now = await see('clear-read')
  expect(now.labels).toContain('1 earlier') // d2, never opened
  expect(now.buttons).not.toContain('clear-read')

  // d7 is resumed: a full cubicle again, under its old number, and unread when it ends
  await see('expand-d7')
  agents = agents.map(a => (a.id === 'd7' ? { ...a, status: 'running', taskStatus: 'running', startTime: clock.now(), label: 'again' } : a))
  await clock.advance(5000)
  now = await see()
  expect(expands(now)).toEqual(['w1', 'd7', 'd6', 'd5', 'd4', 'd3', 'd2'])
  expect(now.texts).toContain('#9 ')
  expect(now.texts.filter(t => t === '● working').length).toBe(2)
  expect(now.buttons).not.toContain('clear-read')
})

test('header is one line at 75 columns: counts joined, no button', async ($, on) => {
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
  const row = (await ui.drawn()).children?.[0] as { children?: { type: string }[] }
  expect(row.children?.map(c => c.type)).toEqual(['Text'])
  expect(await ui.find({ type: 'Text', text: /^office · 1 at work · 3 done · total / })).toBeDefined()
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
  const agents = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id, i) => agent(id, now - 60000 + i, {}))
  on('agent.list', () => ({ value: agents }))
  const viewport = { columns: 200, rows: 50 }
  type Node = { children?: Node[]; props?: Record<string, unknown> }
  // Each row's boxes as their widths; an empty seat (no border) is marked. The header is the first child.
  const layout = async (surface: 'terminal' | 'desktop', bodyColumns: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, viewport, surface })
    const rows = ((await ui.drawn()) as Node).children?.slice(1).map(r => r.children?.map(c => (c.props?.borderStyle ? c.props.width : `seat ${c.props?.width}`)))
    const button = (await ui.find({ type: 'Button', key: surface === 'terminal' ? 'expand-a1' : 'open-a1' }))?.type
    await ui.unmount()
    return { rows, button }
  }
  const [half, third, tenth] = ['50%', '33%', '10%']
  expect(await layout('desktop', 30)).toEqual({ rows: [['100%'], ['100%'], ['100%'], ['100%'], ['100%']], button: 'Button' })
  expect(await layout('desktop', 92)).toEqual({ rows: [[half, half], [half, half], [half, `seat ${half}`]], button: 'Button' })
  expect((await layout('desktop', 120)).rows).toEqual([[third, third, third], [third, third, `seat ${third}`]])
  expect((await layout('desktop', 380)).rows).toEqual([[...Array(5).fill(tenth), ...Array(5).fill(`seat ${tenth}`)]])
  expect(await layout('terminal', 40)).toEqual({ rows: [[36, 36, 36, 36, 36]], button: 'Button' })

  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 40, placement: 'widget' }, viewport, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^office · 5 at work · total / })).toBeDefined()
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

test('desktop: a cubicle opens its detail view with task, activity, failures and the pictures its tools returned', async ($, on) => {
  const clock = mock.clock(on, { now: 10 * 60 * 1000 })
  const now = clock.now()
  let agents: AgentInfo[] = []
  harness(on, () => agents)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'a1' }))
  on('tool.call', () => ({ result: 'ok' }))
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAZAAAADICAYAAAA='
  let reads = 0
  const shot = (id: string) => ({ type: 'tool_result', tool_use_id: id, content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: id } }] })
  on('session.messages', (_, e) => {
    reads++
    if (e.agentId !== 'a1') return { value: { deny: 'no record' } }
    return { value: [
      { role: 'user', content: [{ type: 'text', text: 'the prompt' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't0', name: 'Bash', input: { command: 'npm run a-command-longer-than-thirty-characters' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't0', is_error: true, content: 'exit 1' }] },
      { role: 'assistant', content: [1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ type: 'tool_use', id: `s${i}`, name: 'mcp__blender__render', input: { angle: i } })) },
      { role: 'user', content: [1, 2, 3, 4, 5, 6, 7, 8].map(i => shot(`s${i}`)) },
      { role: 'assistant', content: [{ type: 'text', text: 'All looks right.' }] },
    ] }
  })
  const converted: string[] = []
  on('process.run', (_, e) => {
    converted.push(e.init?.stdin ?? '')
    return { value: { exitCode: 0, stdout: png, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const prompt = `Check the pictures. ${'x'.repeat(400)} THE END`
  await $.agent.spawn({ prompt, description: 'short', subagentType: 'general-purpose' } as never)
  agents = [agent('a1', now - 60000, { name: 'worker', description: 'short' }), agent('a2', now - 50000, { name: 'other' })]
  await $.tool.call({ tool: 'Bash', command: 'npm run a-command-longer-than-thirty-characters', agentId: 'a1', tool_use_id: 't0' } as never)

  const pane = { ...PANE, surface: 'desktop' } as const
  let ui = await $.ui.mount(pane)
  expect(await ui.find({ type: 'Button', key: 'expand-a1' })).toBe(undefined)
  expect(reads).toBe(0) // the grid reads no transcript
  await ui.press({ key: 'open-a1' })
  await ui.unmount()

  ui = await $.ui.mount(pane)
  expect(await ui.find({ type: 'Text', text: /THE END/ })).toBe(undefined)
  expect((await ui.find({ type: 'Text', text: /^\d\d:\d\d ✗ Bash/ }))?.text).toContain('longer-than-thirty-characters')
  expect(await ui.find({ type: 'Text', text: /^All looks right/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Image' })).length).toBe(6) // the last six of eight
  expect(converted).toEqual(['s8', 's7', 's6', 's5', 's4', 's3']) // newest first
  await ui.press({ key: 'task-all' })
  await ui.unmount()
  ui = await $.ui.mount(pane)
  expect(await ui.find({ type: 'Text', text: /THE END/ })).toBeDefined()
  expect([reads, converted.length]).toEqual([1, 6]) // nothing changed: nothing read or converted again
  await ui.press({ key: 'shot-s8-0' })
  await ui.unmount()
  ui = await $.ui.mount(pane)
  expect((await ui.findAll({ type: 'Image' })).length).toBe(1)
  await ui.press({ key: 'back' }) // to the detail view, not the grid
  await ui.unmount()

  // finished: its last text is the report, and dismissing goes back to the grid
  agents = agents.map(a => (a.id === 'a1' ? { ...a, status: 'completed', taskStatus: 'completed' } : a))
  await clock.advance(5000)
  ui = await $.ui.mount(pane)
  expect(await ui.find({ type: 'Text', text: /^Final report$/ })).toBeDefined()
  await ui.press({ key: 'dismiss-a1' })
  await ui.unmount()
  ui = await $.ui.mount(pane)
  expect(await ui.find({ type: 'Button', key: 'open-a1' })).toBe(undefined)
  await ui.press({ key: 'open-a2' }) // no record of this one
  await ui.unmount()
  ui = await $.ui.mount(pane)
  expect(await ui.find({ type: 'Text', text: /cannot be read: no record/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Pictures$/ })).toBe(undefined)
  await ui.unmount()
})

test('the demo has one agent with three renders', async ($, on) => {
  mock.clock(on, { now: 100 * 60 * 1000 })
  harness(on, () => [])
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'office-demo', args: '' } as never)
  const pane = { ...PANE, surface: 'desktop' } as const
  for (const [id, images] of [['m2', 3], ['m4', 0]] as const) {
    let ui = await $.ui.mount(pane)
    await ui.press({ key: `open-${id}` })
    await ui.unmount()
    ui = await $.ui.mount(pane)
    expect((await ui.findAll({ type: 'Image' })).length).toBe(images)
    if (id === 'm4') expect(await ui.find({ type: 'Text', text: /✗ WebSearch/ })).toBeDefined()
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('pictures: files the agent saved, not ones it only read; each once, and an overwritten one anew', async ($, on) => {
  const clock = mock.clock(on, { now: 60 * 60 * 1000 })
  const start = clock.now() - 10 * 60000
  harness(on, () => [agent('a1', start, { name: 'modeller', cwd: '/w' })])
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const files: Record<string, number> = {
    '/w/old.png': start - 5000, // only read
    '/w/out/render 1.png': start + 1000,
    '/r/clay.jpg': start + 2000, // relative to the folder the command went to
    '/w/shot.webp': start + 3000, // also returned as an image by the call that saved it
    '/w/huge.png': start + 4000,
    '/w/$(touch x).png': start + 5000,
  }
  const stats: string[] = []
  on('fs.stat', (_, e) => {
    stats.push(e.path)
    const mtimeMs = files[e.path]
    if (mtimeMs === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file', size: e.path.includes('huge') ? 1e9 : 1000, mtimeMs, isLink: false, realPath: e.path } }
  })
  const image = (data: string) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })
  const use = (id: string, name: string, input: object) => ({ role: 'assistant' as const, content: [{ type: 'tool_use', id, name, input }] })
  const result = (id: string, content: unknown) => ({ role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: id, content }] })
  on('session.messages', () => ({ value: [
    { role: 'user', content: [{ type: 'text', text: 'see /w/prompt.png' }] },
    use('r1', 'Read', { file_path: '/w/old.png' }), result('r1', [image('OLD')]),
    use('b1', 'Bash', { command: 'python render.py --out "out/render 1.png" huge.png https://x.y/web.png' }), result('b1', 'done, wrote gone.png'),
    use('b2', 'Bash', { command: 'cd /r && blender -b scene.blend' }), result('b2', 'Saved: clay.jpg\nTime: 00:02'),
    use('m1', 'mcp__browser__shot', {}), result('m1', [{ type: 'text', text: '{"path":"/w/shot.webp"}' }, image('SHOT')]),
    use('w1', 'Bash', { command: "cp a '/w/$(touch x).png'" }), result('w1', ''),
    use('r2', 'Read', { file_path: '/w/out/render 1.png' }), result('r2', [image('COPY')]),
  ] }))
  const made: { path?: string; stdin?: string }[] = []
  on('process.run', (_, e) => {
    made.push({ path: e.argv[4], stdin: e.init?.stdin })
    return { value: { exitCode: 0, stdout: 'iVBORw0KGgoAAAANSUhEUgAAAZAAAADICAYAAAA=', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pane = { ...PANE, surface: 'desktop' } as const
  let ui = await $.ui.mount(pane)
  expect([stats.length, made.length]).toEqual([0, 0]) // closed: no picture work
  await ui.press({ key: 'open-a1' })
  await ui.unmount()

  const names = async () => {
    ui = await $.ui.mount(pane)
    const all = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => k.startsWith('shot-'))
    await ui.unmount()
    return all
  }
  expect(await names()).toEqual(['shot-/w/$(touch x).png', 'shot-/w/shot.webp', 'shot-/r/clay.jpg', 'shot-/w/out/render 1.png'])
  // each path went as one argument of its own, and no image came from the conversation
  expect(made.map(m => m.path)).toEqual(['/w/$(touch x).png', '/w/shot.webp', '/r/clay.jpg', '/w/out/render 1.png'])
  expect(made.every(m => !m.stdin)).toBe(true)
  expect(stats.some(p => p.includes('x.y') || p.includes('prompt'))).toBe(false)

  files['/r/clay.jpg'] = start + 9000
  expect((await names())[0]).toBe('shot-/r/clay.jpg') // the newest now
  expect(made.slice(4).map(m => m.path)).toEqual(['/r/clay.jpg']) // and the only one converted again
})

test('the office gives the model nothing: a call and a spawn come back as they went', async ($, on) => {
  mock.clock(on, { now: 1000 })
  harness(on, () => [])
  on('ui.open', () => ({ value: { isPlaced: true } }))
  let given: unknown
  on('agent.spawn', (_, e) => { given = e.prompt; return { model: 'm', agentId: 'a1' } })
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(await $.agent.spawn({ prompt: 'as written', description: 'd', subagentType: 'Explore' } as never)).toEqual({ model: 'm', agentId: 'a1' })
  expect(given).toBe('as written')
  const back = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1', tool_use_id: 't' } as never)
  expect(back.context).toBe(undefined)
  expect(back.result).toBe('ok')
})

test('an agent waiting on its own background job is not out; a dismissed one that works again is back', async ($, on) => {
  const clock = mock.clock(on, { now: 60 * 60 * 1000 })
  const at = (status: AgentInfo['status'], taskStatus: AgentInfo['taskStatus']) => agent('a1', clock.now() - 60000, { name: 'worker', status, taskStatus })
  let agents = [at('waiting', 'completed')] // as the engine lists it: the turn is over, its shell still runs
  const { toasts } = harness(on, () => agents)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const see = async (key?: string) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    if (key) await ui.press({ key })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.key)
    await ui.unmount()
    return { texts, buttons }
  }
  const tick = () => clock.advance(5000)
  expect((await see()).texts).toContain('◐ waiting on a job')
  await tick()
  await tick()
  await $.command.run({ command: 'office-clear', args: '' } as never) // clears nothing
  let now = await see()
  expect(now.texts).toContain('◐ waiting on a job')
  expect(now.texts).toContain('1 at work')
  expect(now.buttons).toEqual(['expand-a1'])
  expect(toasts).toEqual([])

  agents = [at('completed', 'completed')] // the job ended
  await tick()
  expect(toasts.length).toBe(1)
  await see('expand-a1')
  await see('dismiss-a1')
  expect((await see()).texts).toEqual(['Office is empty. 1 finished agent dismissed; one comes back if it works again.'])

  agents = [at('waiting', 'completed')] // resumed, then waiting
  await tick()
  expect((await see()).texts).toContain('◐ waiting on a job')
  agents = [at('completed', 'completed')]
  await tick()
  await see('expand-a1')
  now = await see('dismiss-a1') // done, and there to dismiss again
  await tick()
  expect((await see()).buttons).toEqual([])
})
