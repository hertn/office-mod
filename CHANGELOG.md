# Changelog

The version number lives in `.claude-plugin/plugin.json`. Raise it with every release; without that,
people who installed the mod don't get the update.

## 1.2.0 (2026-12-23)

- Claude desktop app, Code tab: click a cubicle to open its detail view, with the full task, live
  activity, the agent's report and the pictures it made. Showing them uses no extra tokens, and the
  pictures stay on your computer. Pictures need a Mac.
- Finished agents move out of the cubicles into a **Clocked out** section, each with a one-line summary
  of what it did. The newest five show, older ones fold into "N earlier", and a failed one stays in
  sight until you open it.
- **Clear read** removes only the finished agents you have opened. It replaces "Dismiss all done";
  `/office-clear` still removes every finished one.
- An agent waiting for its own background job says "waiting on a job" instead of clocking out early.
- An agent that is resumed gets its cubicle back, and every agent keeps its number.

## 1.1.1 (2026-12-23)

- Cubicles fill the width of the pane in the desktop app's Code tab. A minimized pane shows the counts
  only, and the app's own agent list is left alone.

## 1.1.0 (2026-12-20)

- Expand button on each cubicle: the full task, the whole progress line and the last 20 tool calls.

## 1.0.0 (2026-12-20)

- First release: a numbered cubicle for every subagent, with its task, progress, cost and time on the
  clock, plus slacking alerts, toasts and a chime.
