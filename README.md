<p align="center">
  <img src="docs/icon.svg" width="88" height="88" alt="Office Mod icon: a white desk between two cubicle walls on a teal-to-blue rounded square">
</p>

<h1 align="center">Office Mod</h1>

<p align="center">
  Every Claude Code subagent gets its own cubicle.
</p>

<p align="center">
  <a href="https://hertn.github.io/office-mod/"><img src="https://img.shields.io/badge/website-open-2ea44f?style=flat&amp;labelColor=15181e" alt="Website"></a>
  <img src="https://img.shields.io/badge/Claude%20Code-mod-2b6cb0?style=flat&amp;labelColor=15181e" alt="Claude Code mod">
  <a href="https://github.com/hertn/office-mod/blob/main/LICENSE"><img src="https://img.shields.io/github/license/hertn/office-mod?style=flat&amp;labelColor=15181e&amp;color=blue" alt="License"></a>
  <a href="https://ko-fi.com/hertn"><img src="https://img.shields.io/badge/support-%E2%9D%A4%20Ko--fi-ff5e5b?style=flat&amp;labelColor=15181e&amp;logo=kofi&amp;logoColor=white" alt="Support on Ko-fi"></a>
</p>

Open the Office pane and watch your agents at work: each one sits in a numbered cubicle with its
task, what it is doing right now, its cost and how long it's been on the clock. Workers that go
quiet for five minutes are marked slacking, finished ones clock out with a toast and a chime, and a
Dismiss button (or Dismiss all done) clears them away, and more.

<p align="center">
  <img src="docs/screenshots/1-office.png" width="860" alt="Claude Code with the Office pane docked on the right: four agents in numbered cubicles, two working, two done">
</p>

<p align="center">
  <img src="docs/screenshots/2-slacking.png" width="420" alt="One agent marked slacking, one failed, one waiting, and a clocked-out toast">
  <img src="docs/screenshots/3-cubicles.png" width="420" alt="Close-up of the Office pane with six cubicles">
</p>

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install office --marketplace hertn/office-mod
```

Answer `y` to add the marketplace, then press Enter for the user scope. The mod is active right
away, and in every session after that.

From a shell:

```bash
claude plugin install office --marketplace hertn/office-mod
```

In the Claude desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace**
with `hertn/office-mod`, then **Add plugin**.

## Use it

The Office opens by itself when an agent starts (as a sidebar, on terminals wide enough for one;
`/office` opens it at any width). Each cubicle shows:

- `#n` and the agent's task
- its mood: **working**, **waiting**, **SLACKING · quiet 6m**, **done** or **failed**
- `in 10:14 out 10:22`, when it clocked in and out, and how long it has been on the clock
- its cost (`≈` when Claude Code gives no price and the mod estimates it from tokens)
- the line it is working on right now
- a **▾ Expand** button that shows the full task, progress and its last 20 tool calls
- a **✕ Dismiss** button once it is done or failed

The header counts who is at work, done and failed, adds up the total cost, and has a
**✕ Dismiss all done** button.

A worker is slacking after five minutes with no sign of life: no tokens moving, no tool call in
flight and no model request. A long test run counts as work. Waiting for your answer never counts
as slacking. Every change to slacking, done or failed shows a toast, and clocking out plays a chime.

| Command | What it does |
| --- | --- |
| `/office` | Open the Office pane |
| `/office-demo` | Fill the office with mock agents to try it (run again to remove them) |
| `/office-clear` | Clear every finished cubicle |
| `/agentlist` | Terminal only: fold or unfold Claude Code's own agent list under the prompt (folded to one line by default) |

## Requirements

A Claude Code version with mods (plugins with a hooks module). Built and tested in the terminal on
Claude Code 2.1.353.

## Develop

```bash
claude --plugin-dir .            # run it from this folder
claude plugin test .             # run the tests in hooks/office.test.tsx
claude plugin validate .
```

Claude Code writes the API types to `.claude-plugin/types/` when it loads the mod (git ignores the
folder). The screenshots are mock-ups built from the pane's real layout: `docs/source/render.sh`
redraws them.

## Support

Office Mod is free and open source. If it kept your agents in line, you can
[buy me a coffee on Ko-fi](https://ko-fi.com/hertn).

## License

MIT. Not affiliated with or endorsed by Anthropic.
