import type { Approval } from "@durandal/hooks/decision";
import type { Answer } from "@durandal/tools/answer";
import type { TuiAltScreen } from "@earendil-works/pi-tui";
import { agentId } from "../chat/agent-id.ts";
import type { Chat } from "../chat/session.ts";
import { requestApproval } from "./approval.ts";
import { chooseDecisionModel } from "./choose-decision-model.ts";
import { requestAnswers } from "./questions/request-answers.ts";
import type { TerminalStatus } from "./terminal-status.ts";

// A session has one terminal. Questions and approvals from all agents share its overlay.
export function bindDialogs(tui: TuiAltScreen, chat: Chat, status: TerminalStatus): () => void {
  let tail = Promise.resolve();
  function enqueue<T>(show: () => Promise<T>): Promise<T> {
    const result = tail.then(show);
    tail = result.then(
      (): void => {},
      (): void => {},
    );
    return result;
  }

  const ask: NonNullable<Chat["questions"]["prompt"]> = (questions, signal, agent) =>
    enqueue(
      (): Promise<Answer[] | undefined> =>
        requestAnswers(tui, questions, signal, agentId(agent), status),
    );
  const approve: NonNullable<Chat["permissions"]["prompt"]> = (
    call,
    signal,
    agent,
    base,
    scope,
    reason,
  ) =>
    enqueue(
      (): Promise<Approval> =>
        requestApproval(tui, call, signal, agent && agentId(agent), base, status, scope, reason),
    );
  const previousQuestion = chat.questions.prompt;
  const previousApproval = chat.permissions.prompt;
  const previousSelection = chat.decisionSelection.prompt;
  const choose: NonNullable<Chat["decisionSelection"]["prompt"]> = (names, source) =>
    enqueue((): Promise<string | undefined> => chooseDecisionModel(tui, names, source));
  chat.decisionSelection.prompt = choose;
  chat.questions.prompt = ask;
  chat.permissions.prompt = approve;
  return (): void => {
    chat.questions.prompt = previousQuestion;
    chat.permissions.prompt = previousApproval;
    chat.decisionSelection.prompt = previousSelection;
  };
}
