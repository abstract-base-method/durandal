import type { ConversationId } from "@earendil-works/pi-durable";
import type { Answer } from "./answer.ts";
import type { Question } from "./question.ts";

export interface Questions {
  prompt:
    | ((
        questions: readonly Question[],
        signal: AbortSignal | undefined,
        agent: ConversationId,
      ) => Promise<Answer[] | undefined>)
    | undefined;
}
