import type { JsonValue } from "@earendil-works/chord/json";

export interface ToolLine {
  role: "tool";
  order: number;
  intelligentlyApproved?: true;
  group?: number;
  agent: string;
  name: string;
  args: JsonValue;
  text: string;
  diff?: string;
  status: "running" | "done" | "error";
}

export type AgentMessage = {
  role: "agent";
  from: string;
  recipients: string[];
  mode: "direct" | "broadcast" | "review" | "launch";
  text: string;
};

export type DeveloperLine = {
  role: "developer";
  agent: string;
  path: string;
  text: string;
};

export type ServiceLine = {
  role: "service";
  agent: string;
  service: "searxng";
  runtime: string;
  image: string;
  name: string;
  containerId: string;
  text: string;
};

export type GoalInput = "start" | "steer";

export type Line =
  | DeveloperLine
  | ServiceLine
  | AgentMessage
  | { role: "assistant"; text: string }
  | { role: "user"; text: string; goal?: GoalInput }
  | ToolLine;
