import { produce } from 'solid-js/store';
import { invoke } from '../lib/ipc';
import { IPC } from '../../electron/ipc/channels';
import { store, setStore } from './core';
import type { AgentDef } from '../ipc/types';
import type { Agent } from './types';
import { refreshTaskStatus, clearAgentActivity, markAgentSpawned } from './taskStatus';

function parseCodeBuddyResumeSessionId(lines: string[]): string | undefined {
  const text = lines.join('\n');
  const match =
    text.match(/To resume this session:\s*codebuddy\s+--resume(?:=|\s+)([0-9a-f-]{8,})\b/i) ??
    text.match(/\bcodebuddy\s+--resume(?:=|\s+)([0-9a-f-]{8,})\b/i);
  return match?.[1];
}

export async function loadAgents(): Promise<void> {
  const defaults = await invoke<AgentDef[]>(IPC.ListAgents);
  const custom = store.customAgents;
  const customIds = new Set(custom.map((a) => a.id));
  setStore('availableAgents', [...defaults.filter((d) => !customIds.has(d.id)), ...custom]);
}

export async function addAgentToTask(taskId: string, agentDef: AgentDef): Promise<void> {
  const task = store.tasks[taskId];
  if (!task) return;

  const agentId = crypto.randomUUID();
  const agent: Agent = {
    id: agentId,
    taskId,
    def: agentDef,
    resumed: false,
    resumeSessionId: undefined,
    status: 'running',
    exitCode: null,
    signal: null,
    lastOutput: [],
    generation: 0,
  };

  setStore(
    produce((s) => {
      s.agents[agentId] = agent;
      s.tasks[taskId].agentIds.push(agentId);
      s.activeAgentId = agentId;
    }),
  );

  // Start the agent as "busy" immediately, before any PTY data arrives.
  markAgentSpawned(agentId);
}

export function markAgentExited(
  agentId: string,
  exitInfo: { exit_code: number | null; signal: string | null; last_output: string[] },
): void {
  const agent = store.agents[agentId];
  const codebuddyResumeSessionId =
    agent?.def.id === 'codebuddy' ? parseCodeBuddyResumeSessionId(exitInfo.last_output) : undefined;
  setStore(
    produce((s) => {
      if (s.agents[agentId]) {
        s.agents[agentId].status = 'exited';
        s.agents[agentId].exitCode = exitInfo.exit_code;
        s.agents[agentId].signal = exitInfo.signal;
        s.agents[agentId].lastOutput = exitInfo.last_output;
        if (s.agents[agentId].def.id === 'codebuddy' && codebuddyResumeSessionId) {
          s.agents[agentId].resumeSessionId = codebuddyResumeSessionId;
        }
      }
    }),
  );
  if (agent) {
    clearAgentActivity(agentId);
    refreshTaskStatus(agent.taskId);
  }
}

export function restartAgent(agentId: string, useResumeArgs: boolean): void {
  setStore(
    produce((s) => {
      if (s.agents[agentId]) {
        s.agents[agentId].status = 'running';
        s.agents[agentId].exitCode = null;
        s.agents[agentId].signal = null;
        s.agents[agentId].lastOutput = [];
        s.agents[agentId].resumed = useResumeArgs;
        if (!useResumeArgs) s.agents[agentId].resumeSessionId = undefined;
        s.agents[agentId].generation += 1;
      }
    }),
  );
  markAgentSpawned(agentId);
}

export function addCustomAgent(agent: AgentDef): void {
  setStore(
    produce((s) => {
      s.customAgents.push(agent);
    }),
  );
  void refreshAvailableAgents();
}

export function removeCustomAgent(agentId: string): void {
  setStore(
    produce((s) => {
      s.customAgents = s.customAgents.filter((a) => a.id !== agentId);
    }),
  );
  void refreshAvailableAgents();
}

export function updateCustomAgent(agentId: string, updated: AgentDef): void {
  setStore(
    produce((s) => {
      const idx = s.customAgents.findIndex((a) => a.id === agentId);
      if (idx >= 0) s.customAgents[idx] = updated;
    }),
  );
  void refreshAvailableAgents();
}

/** Rebuild availableAgents from backend defaults + custom agents. */
async function refreshAvailableAgents(): Promise<void> {
  const defaults = await invoke<AgentDef[]>(IPC.ListAgents);
  const custom = store.customAgents;
  const customIds = new Set(custom.map((a) => a.id));
  setStore('availableAgents', [...defaults.filter((d) => !customIds.has(d.id)), ...custom]);
}
