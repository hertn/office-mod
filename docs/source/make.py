# Builds the mock screenshots (shot-*.html) from the real Office pane layout; render.sh turns them into PNGs.
import html, os
D = os.path.dirname(os.path.abspath(__file__))
W, H = 160, 34

class Screen:
    def __init__(s, w=W, h=H): s.w, s.h = w, h; s.c = [[(' ', '')] * w for _ in range(h)]
    def put(s, x, y, text, cls=''):
        for i, ch in enumerate(text):
            if 0 <= x + i < s.w and 0 <= y < s.h: s.c[y][x + i] = (ch, cls)
    def box(s, x, y, w, h, cls='', title=''):
        s.put(x, y, '╭' + '─' * (w - 2) + '╮', cls); s.put(x, y + h - 1, '╰' + '─' * (w - 2) + '╯', cls)
        for r in range(y + 1, y + h - 1): s.put(x, r, '│', cls); s.put(x + w - 1, r, '│', cls)
        if title: s.put(x + 2, y, f' {title} ', 'b')
    def html(s):
        # non-ASCII glyphs can come from a wider fallback font: pin each to one cell so the boxes line up
        esc = lambda t: ''.join(f'<b class="w">{html.escape(ch)}</b>' if ord(ch) > 127 else html.escape(ch) for ch in t)
        out = []
        for row in s.c:
            line, cur, buf = '', None, ''
            for ch, cls in row:
                if cls != cur:
                    if buf: line += f'<span class="{cur}">{esc(buf)}</span>' if cur else esc(buf)
                    cur, buf = cls, ''
                buf += ch
            if buf: line += f'<span class="{cur}">{esc(buf)}</span>' if cur else esc(buf)
            out.append(line)
        return '\n'.join(out)

MOOD = {'working': ('g', '●'), 'done': ('c', '✓'), 'failed': ('r', '✗'), 'waiting': ('y', '◐'), 'slacking': ('y', '●')}

def cubicle(s, x, y, h, no, name, mood, word, inout, clock, cost, doing=''):
    cls, dot = MOOD[mood]
    s.box(x, y, 36, h, cls)
    s.put(x + 2, y + 1, f'#{no} {name}', 'b')
    s.put(x + 2, y + 2, f'{dot} {word}', cls)
    s.put(x + 2, y + 3, inout); s.put(x + 2, y + 4, f'on the clock {clock}'); s.put(x + 2, y + 5, cost, 'd')
    r = y + 6
    if doing: s.put(x + 2, r, doing[:32], 'd'); r += 1
    s.put(x + 2, r, '▾ Expand', 'd')

# The Clocked out section: (no, name, mood, out, took, cost, what it did, opened before)
def clocked(s, x, y, right, entries):
    s.put(x, y, 'Clocked out', 'b')
    n = sum(e[7] for e in entries)
    if n: s.put(right - len(f'Clear read ({n})'), y, f'Clear read ({n})', 'd')
    for i, (no, name, mood, out, took, cost, did, read) in enumerate(entries):
        cls, dot = MOOD[mood]; r = y + 1 + 2 * i; title = f'#{no} {name}'
        s.put(x, r, dot, 'd' if read else cls); s.put(x + 2, r, title, 'd' if read else 'r' if mood == 'failed' else 'b')
        s.put(x + 2 + len(title), r, f"{' · failed' if mood == 'failed' else ''} · out {out} · {took} · {cost}", 'd')
        s.put(right - 4, r, 'More', 'd'); s.put(x + 2, r + 1, did, 'd' if read else '')

def header(s, x, y, parts):
    for text, cls in parts: s.put(x, y, text, cls); x += len(text)

def frame(s, px, pw, chat, prompt=''):
    for i, (text, cls) in enumerate(chat): s.put(1, 1 + i, text, cls)
    s.box(0, H - 5, px - 1, 3, 'd'); s.put(2, H - 4, '> ', 'b'); s.put(4, H - 4, prompt)
    s.put(2, H - 2, '? for shortcuts', 'd'); s.put(px - 22, H - 2, 'Opus 5.5 · 4 agents', 'd')
    s.box(px, 0, pw, H - 1, 'd', 'Office')

def page(title, body, scale=1.0):
    css = open(os.path.join(D, 'shot.css')).read()
    return f'<!DOCTYPE html><html><head><meta charset="utf-8"><style>{css}</style></head><body><div class="win"><div class="bar"><i></i><i></i><i></i><span>{title}</span></div><div class="term"><pre style="font-size:{12.5*scale}px">{body}</pre></div></div></body></html>'

CHAT = [
    ('> fix the flaky login test, update the API docs and check the site', 'u'),
    ('', ''),
    ("● I'll hand these to four agents so they run side by side.", ''),
    ('', ''),
    ('● Agent(Fix flaky login test)', 'b'), ('  ⎿  Running in the background', 'd'), ('', ''),
    ('● Agent(Update API docs)', 'b'), ('  ⎿  Running in the background', 'd'), ('', ''),
    ('● Agent(Fix repeated text on site)', 'b'), ('  ⎿  Done · 3 tool uses · 21s', 'd'), ('', ''),
    ('● Agent(Check broken links)', 'b'), ('  ⎿  Done · 9 tool uses · 4m 2s', 'd'), ('', ''),
    ('● Two are done: the repeated paragraph is gone and every link', ''),
    ('  answers. The test fix and the docs are still on the clock.', ''),
]
PX, PW = 80, 80

def shot1():
    s = Screen(); frame(s, PX, PW, CHAT)
    x0 = PX + 2
    header(s, x0, 2, [('office', 'b'), (' · ', 'd'), ('2 at work', 'g'), (' · ', 'd'), ('2 done', 'c'), (' · ', 'd'), ('total $1.76', '')])
    cubicle(s, x0, 4, 9, 1, 'Fix flaky login test', 'working', 'working', 'in 10:14', '3m 12s', '$0.41', 'Running the login tests again')
    cubicle(s, x0 + 37, 4, 9, 2, 'Update API docs', 'working', 'working', 'in 10:15', '2m 40s', '$0.83', 'Adding examples to docs/api.md')
    clocked(s, x0, 14, PX + PW - 2, [(3, 'Fix repeated text on site', 'done', '10:22', '21s', '$0.26', 'Removed the duplicate paragraph', False),
        (4, 'Check broken links', 'done', '10:19', '4m', '$0.26', 'All 86 links work', True)])
    return s

def shot2():
    chat = [('> run the full test suite and plan the database migration', 'u'), ('', ''),
            ("● Starting four agents: tests, the flaky test, the site text and a plan.", ''), ('', ''),
            ('● Agent(Run full test suite)', 'b'), ('  ⎿  Running in the background', 'd'), ('', ''),
            ('● Agent(Find flaky test cause)', 'b'), ('  ⎿  Failed', 'r'), ('', ''),
            ('● Agent(Fix repeated text on site)', 'b'), ('  ⎿  Done · 3 tool uses · 21s', 'd'), ('', ''),
            ('● Agent(Plan the migration)', 'b'), ('  ⎿  Waiting for your answer', 'd')]
    s = Screen(); frame(s, PX, PW, chat, 'yes, keep the old column for now')
    x0 = PX + 2
    header(s, x0, 2, [('office', 'b'), (' · ', 'd'), ('2 at work', 'g'), (' · ', 'd'), ('1 done', 'c'), (' · ', 'd'), ('1 failed', 'r'), (' · ', 'd'), ('total $1.58', '')])
    cubicle(s, x0, 4, 9, 1, 'Run full test suite', 'slacking', 'SLACKING · quiet 6m', 'in 10:02', '11m 30s', '$0.31', 'Running the integration tests')
    cubicle(s, x0 + 37, 4, 9, 4, 'Plan the migration', 'waiting', 'waiting', 'in 10:08', '5m 51s', '$0.92', 'Asked which column to keep')
    clocked(s, x0, 14, PX + PW - 2, [(3, 'Fix repeated text on site', 'done', '10:22', '21s', '$0.26', 'Removed the duplicate paragraph', False),
        (2, 'Find flaky test cause', 'failed', '10:12', '7m', '$0.09', 'Could not reach the test server', False)])
    t = '#3 Fix repeated text on site clocked out: Removed the duplicate paragraph'
    s.box(1, H - 9, len(t) + 4, 3, 'c'); s.put(3, H - 8, t)
    return s

def shot3():
    s = Screen(118, 23); x0 = 2
    s.box(0, 0, 118, 23, "d", "Office")
    header(s, x0, 2, [('office', 'b'), (' · ', 'd'), ('3 at work', 'g'), (' · ', 'd'), ('2 done', 'c'), (' · ', 'd'), ('1 failed', 'r'), (' · ', 'd'), ('total ≈$3.41', '')])
    cubicle(s, x0, 4, 9, 2, 'Build menu bar app', 'working', 'working', 'in 09:52', '18m 3s', '≈$1.27', 'Compiling the release build')
    cubicle(s, x0 + 37, 4, 9, 5, 'Run full test suite', 'slacking', 'SLACKING · quiet 6m', 'in 09:18', '52m 10s', '$0.31', 'Running the integration tests')
    cubicle(s, x0 + 74, 4, 9, 6, 'Plan the migration', 'waiting', 'waiting on a job', 'in 09:55', '15m 40s', '$0.92', 'Testing it on a copy')
    clocked(s, x0, 14, 116, [(4, 'Find flaky test cause', 'failed', '10:12', '7m', '$0.01', 'Could not reach the test server', False),
        (3, 'Review login form', 'done', '10:10', '9m', '$0.06', 'Two small problems found, both in the error messages', False),
        (1, 'Research API rate limits', 'done', '09:48', '6m', '$0.84', 'Found the size limits for 8 items', True)])
    return s

for name, s, title, sc in [('1-office', shot1(), 'claude — my-app', 1.0), ('2-slacking', shot2(), 'claude — my-app', 1.0), ('3-cubicles', shot3(), 'Office pane, close up', 1.36)]:
    open(os.path.join(D, f'shot-{name}.html'), 'w').write(page(title, s.html(), sc))

# The desktop app's Code tab, drawn as HTML: the /office-demo agents at 10:40, laid out as register.tsx draws them for `desktop`.
# One difference: the demo's #5 waits for another agent; here it waits on its own background job, to show that status.
E = html.escape

def app(pane):
    css = open(os.path.join(D, 'app.css')).read()
    return f'''<!DOCTYPE html><html><head><meta charset="utf-8"><style>{css}</style></head><body><div class="app">
<div class="side"><div class="lights"><i></i><i></i><i></i></div><p>+ &nbsp;New</p><p class="sel">Build a 3D model</p></div>
<div class="chat"><div class="top">Build a 3D model</div><div class="talk"><p class="me">Build a 3D model of a striped beach ball. While that runs, get the rest of the to-do list done.</p>
<p>I'll give each job to its own agent, so they run side by side.</p><p class="d">14 agents started</p><p>Nine have finished. The model is on its last render, and the full test suite is still running.</p></div>
<div class="ask d">Type / for commands</div><div class="under d">my-app &nbsp;·&nbsp; Local</div></div>
<div class="pane"><div class="top"><span class="tab">Plugin <span class="d">office &nbsp;×</span></span></div><div class="body">{pane}</div></div></div></body></html>'''

def facts(no, name, mood, word, start, clock, cost):
    cls, dot = MOOD[mood]
    return f'<div><b>#{no} {E(name)}</b></div><div class="{cls}">{dot} {word}</div><div>in {start}</div><div>on the clock {clock}</div><div class="d">{cost}</div>'

def app1():
    desks = [(1, 'Run full test suite', 'working', 'working', '09:48', '52m 0s', '$0.31', 'Running the integration tests'),
        (5, 'Plan the migration', 'waiting', 'waiting on a job', '10:15', '25m 0s', '$0.92', 'Testing the migration on a copy'),
        (6, 'Build 3D model', 'working', 'working', '10:22', '18m 0s', '≈$1.27', 'Rendering the last preview, checking the light on the left side'),
        (8, 'Review login form', 'slacking', 'SLACKING · quiet 6m', '10:28', '12m 0s', '$0.06', 'Waiting on nothing in particular'),
        (14, 'Write README', 'working', 'working', '10:39', '10s', '$0.00', 'Starting up')]
    cubs = [f'<div class="cub {MOOD[d[2]][0]}"><div style="color:#ececec">{facts(*d[:7])}<div class="d name">{d[7]}</div><div class="d">Open ›</div></div></div>' for d in desks] + ['<div class="seat"></div>']
    out = [(13, 'Rename the photo folders', 'done', '10:39', '2m', '$0.05', 'Renamed 214 folders to YYYY-MM-DD place.'),
        (11, 'Compare two backup tools', 'done', '10:38', '6m', '$0.10', 'Both tools restore correctly; the second one is twice as fast over the network.'),
        (9, 'Check links on the site', 'done', '10:36', '7m', '$0.15', 'All 86 links work except two: the old shop page and the 2019 press kit.'),
        (12, 'Translate the menu', 'done', '10:35', '2m', '$0.20', 'Translated 41 menu items into Finnish and Estonian. Two dish names were kept as they are.'),
        (7, 'Fix the clock widget', 'done', '10:34', '7m', '$0.25', 'The widget lost an hour because it ignored daylight saving time. Fixed and tested on both dates.'),
        (10, 'Find flaky test cause', 'failed', '10:33', '2m', '$0.01', 'Search returned nothing usable')]
    rows = ''.join(f'''<div class="out"><div class="name"><span class="{MOOD[m][0]}">{MOOD[m][1]}</span> <b{' class="r"' if m == 'failed' else ''}>#{no} {n}</b><span class="d">{' · failed' if m == 'failed' else ''} · out {at} · {took} · {cost}</span></div><div class="did">{did}</div></div>''' for no, n, m, at, took, cost, did in out)
    return ('<div><b>office</b> <span class="d">·</span> <span class="g">5 at work</span> <span class="d">·</span> <span class="c">8 done</span> <span class="d">·</span> <span class="r">1 failed</span> <span class="d">·</span> total ≈$4.81</div>'
        + ''.join(f'<div class="row">{cubs[i]}{cubs[i + 1]}</div>' for i in (0, 2, 4)) + f'<div><b>Clocked out</b>{rows}<span class="btn">3 earlier</span></div>')

def app2():
    task = ('Build a 3D model of a striped beach ball in Blender. Plan the shape first, then write one Python script that makes it. '
        'Render a wireframe, a clay preview and a finished picture, and fix what looks wrong between them. Keep the light soft and '
        'from the top left, the background plain and dark, and the stripes even. Report the script you wrote, the render settings and anything left open.')
    shots = ''.join(f'<div><img src="ball-{n}.png" alt=""><span class="d">ball-{n}.png · {at}</span></div>' for n, at in (('final', '10:39'), ('clay', '10:36'), ('wire', '10:33')))
    calls = ''.join(f'<div class="d">{c}</div>' for c in ('10:39 Bash blender -b -P ball.py -- final', '10:36 Bash blender -b -P ball.py -- clay', '10:33 Bash blender -b -P ball.py -- wire', '10:31 Write ball.py'))
    return (f'''<div><span class="btn" style="color:#ececec">‹ Back</span></div><div>{facts(6, 'Build 3D model', 'working', 'working', '10:22', '18m 0s', '≈$1.27')}</div>
<div><b>Task</b><div>{task[:280]}…</div><span class="btn">Show all</span></div>
<div><b>Latest</b><div>The clay preview looks round and the light is right. Rendering the finished picture with the stripes now.</div></div>
<div><b>Pictures</b><div class="shots">{shots}</div></div><div><b>42 tool calls, newest first</b>{calls}</div>''')

for name, pane in [('4-desktop', app1()), ('5-desktop-detail', app2())]:
    open(os.path.join(D, f'shot-{name}.html'), 'w').write(app(pane))
