import type { Approvals } from "@durandal/hooks/approvals";
import type { todoPlan } from "@durandal/tools";
import type { Questions } from "@durandal/tools/questions";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Line } from "./line.ts";

export class DecisionModelError extends Error {}

export interface DecisionSelection {
  readonly source: string | undefined;
  prompt: ((models: readonly string[], source: string) => Promise<string | undefined>) | undefined;
  ensure(): Promise<void>;
}

export type Prompt = { kind: "message" | "goal"; text: string };

export interface TodoNode extends Omit<ReturnType<typeof todoPlan>["tasks"][number], "parent"> {
  key: string;
  parent: string | undefined;
  owner: string;
  agents: { name: string; working: boolean }[];
}

export interface AgentNode {
  name: string;
  parent: string | undefined;
}

export interface AgentView {
  nodes: AgentNode[];
  selected: string;
  model: string | undefined;
  lines: Line[];
  partial: string;
  running: boolean;
}

export interface Chat {
  readonly session: string;
  readonly savedSession: string | undefined;
  todos(): Promise<TodoNode[]>;
  onTodosChanged(update: () => void): () => void;
  agents(selected: string): Promise<AgentView>;
  readonly questions: Questions;
  readonly permissions: Approvals;
  readonly skills: ReadonlyMap<string, string>;
  readonly catalog: readonly string[];
  readonly model: string | undefined;
  readonly decisionModel: string | undefined;
  readonly decisionSelection: DecisionSelection;
  readonly effort: ModelThinkingLevel;
  readonly efforts: readonly ModelThinkingLevel[];
  readonly queued: { name: string; effort: ModelThinkingLevel } | undefined;
  readonly reviewing: boolean;
  rememberTheme(name: string): void;
  selectModel(name: string): Promise<void>;
  setEffort(level: string): Promise<void>;
  goal(prompt: string): Promise<void>;
  steer(text: string): boolean;
  requestGoalSummary(text: string, signal: AbortSignal): Promise<string | undefined>;
  refreshModels(): Promise<void>;
  stream(update: (text: string) => void): () => void;
  onToolsChanged(update: () => void): () => void;
  history(): Promise<Line[]>;
  requestTitle(history: readonly Line[], signal: AbortSignal): Promise<string | undefined>;
  newSession(): Promise<void>;
  reset(name?: string): Promise<void>;
  send(text: string): Promise<void>;
  resume(): Promise<void>;
  abort(): Promise<void>;
  close(): Promise<void>;
}
