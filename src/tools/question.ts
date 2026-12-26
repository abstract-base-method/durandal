import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { arr, obj, type Static } from "@earendil-works/pi-schema";
import { type ToolContext, textResult } from "./execution.ts";
import { type Answer, matchesQuestion } from "./questions/answer.ts";
import type { Question } from "./questions/question.ts";
import type { Questions } from "./questions/questions.ts";
import { questionSchema } from "./questions/schema.ts";

const schema = obj({ questions: arr(questionSchema, { minItems: 1 }) });

export function questionTool(channel: Questions): ToolRegistration {
  return defineTool({
    name: "question",
    description:
      "Ask the user one or more questions in order. Use text, number, boolean, multi-choice (pick one option), or multi-select (pick several). Provide options for the two choice types only. All types include a free-text Other option automatically. Respect cancellation.",
    parameters: schema,
    async execute(
      { questions }: Static<typeof schema>,
      api: ToolExecutionApi,
      ctx: ToolContext,
    ): Promise<ToolExecutionResult> {
      for (const item of questions) {
        if (!item.question.trim()) throw new Error("Question text cannot be blank.");
        if (!("options" in item)) continue;
        const labels = item.options.map((label: string): string => label.trim().toLowerCase());
        if (
          labels.includes("") ||
          labels.includes("other") ||
          new Set(labels).size !== labels.length
        )
          throw new Error("Use distinct, nonblank options and omit the built-in Other option.");
      }

      if (!channel.prompt) throw new Error("No interactive question prompt is available.");
      ctx.abortSignal?.throwIfAborted();
      const answers = await channel.prompt(questions, ctx.abortSignal, api.conversationId);
      ctx.abortSignal?.throwIfAborted();
      if (!answers) return textResult(JSON.stringify({ cancelled: true }));
      if (answers.length !== questions.length) throw new Error("Expected one answer per question.");
      const results: (Pick<Question, "question" | "type"> & Answer)[] = [];
      for (const [index, item] of questions.entries()) {
        const answer = answers[index];
        if (!matchesQuestion(item, answer))
          throw new Error(`Invalid answer for question ${index + 1} (${item.type}).`);
        results.push({ question: item.question, type: item.type, ...answer });
      }
      return textResult(JSON.stringify({ answers: results }));
    },
  });
}
