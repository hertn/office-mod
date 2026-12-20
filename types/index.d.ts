// One tool call on an agent's desk log: the tool, a short detail, when.
export type Call = { tool: string; detail: string; at: number }
// Last 20 calls per agent, newest last, and how many it has made.
export type Activity = { log: Call[]; count: number }
// What the office last told the person about an agent, and when it clocked out.
export type Mood = 'working' | 'waiting' | 'slacking' | 'done' | 'failed' | 'idle'
export type Seen = { mood: Mood; finishedAt?: number }
// An agent's last sign of life (tokens moving, a tool call, a model request) and its token count then.
export type Life = { at: number; tokens: number }
// What one cubicle shows, from a real agent or a mock one.
export type Desk = {
  id: string; name: string; description?: string; type: string; model?: string; status: string; taskStatus: string; label: string
  startTime: number; tokens: number; log: Call[]; lastAt: number; calls: number
  cost: number; costIsEstimate: boolean; finishedAt?: number
  samples: number[]; running: Call[]; reqAt?: number
}
// One agent's tool calls in flight, by tool_use_id.
export type InFlight = Record<string, Call>

declare module 'claude-code' {
  interface PluginState {
    office: {
      activity: Shaped<Record<string, Activity>>
      seen: Shaped<Record<string, Seen>>
      // Tool calls in flight: agent id, then tool_use_id.
      inflight: Shaped<Record<string, InFlight>>
      life: Shaped<Record<string, Life>>
      demo: Shaped<boolean>
      tick: Shaped<number>
      // Built-in agent list under the prompt unfolded.
      rowsOpen: Shaped<boolean>
      // Finished cubicles kept until /office-clear.
      kept: Shaped<Record<string, Desk>>
      cleared: Shaped<string[]>
      // Cubicle ids opened with Expand.
      expanded: Shaped<string[]>
    }
  }
}
