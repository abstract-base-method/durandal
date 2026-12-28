import { isDeepStrictEqual } from "node:util";
import { promptHookMessages } from "@durandal/hooks";
import type { ChatHooks, ModelRequestPurpose } from "@durandal/hooks/handlers";
import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/chord/context";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";

const reviewContexts = new WeakSet<object>();

/** Mark a ChatGPT review request so the shared pre-prompt hook can enforce review integrity. */
export function permissionReviewContext<T extends { messages: Message[] }>(context: T): T {
  reviewContexts.add(context);
  return context;
}

export class ReviewPromptChanged extends Error {
  constructor() {
    super("Permission review prompt changed.");
    this.name = "ReviewPromptChanged";
  }
}

function contextFor(signal: AbortSignal | undefined): Context {
  return signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT;
}

function requestPurpose(context: object): ModelRequestPurpose {
  return reviewContexts.has(context)
    ? { kind: "permission-review" }
    : { kind: "direct", operation: "completeSimple" };
}

async function promptMessages(
  hooks: ChatHooks,
  messages: readonly Message[],
  purpose: ModelRequestPurpose,
  ctx: Context,
): Promise<{ messages: readonly Message[]; changed: boolean }> {
  const original = structuredClone(messages);
  const request = { messages: structuredClone(messages), purpose: structuredClone(purpose) };
  const returned = await hooks.prePrompt?.(request, undefined, ctx);
  let candidate: readonly Message[];
  try {
    candidate = promptHookMessages(returned, request.messages);
  } catch (error: unknown) {
    if (purpose.kind === "permission-review") throw new ReviewPromptChanged();
    throw error;
  }
  const detached = structuredClone(candidate);
  return { messages: detached, changed: !isDeepStrictEqual(original, detached) };
}

/** Models facade for direct requests; GenerationTask requests keep their genuine HookApi path. */
export function createModelGateway(models: Models, hooks: ChatHooks): Models {
  const gateway = withClientIdentity(models, {});
  gateway.completeSimple = async (
    ...args: Parameters<Models["completeSimple"]>
  ): Promise<AssistantMessage> => {
    const [model, context, options] = args;
    const purpose = requestPurpose(context);
    const exactReview = purpose.kind === "permission-review";
    const normalized = normalizeContext(context).messages;
    const prepared = await promptMessages(hooks, normalized, purpose, contextFor(options?.signal));
    if (exactReview && prepared.changed) throw new ReviewPromptChanged();
    const response = await models.completeSimple(
      model,
      hooks.prePrompt ? { messages: [...prepared.messages] } : context,
      options,
    );
    const result = structuredClone(response);
    const original = structuredClone(result);
    await hooks.preCompletion?.(result, "final");
    if (exactReview && !isDeepStrictEqual(original, result)) throw new ReviewPromptChanged();
    return structuredClone(result);
  };
  gateway.classify = async (
    ...args: Parameters<Models["classify"]>
  ): Promise<Awaited<ReturnType<Models["classify"]>>> => {
    const [model, context, options] = args;
    const snapshot = structuredClone(context);
    const serialized: Message[] = [
      { role: "user", content: JSON.stringify(snapshot), timestamp: Date.now() },
    ];
    const prepared = await promptMessages(
      hooks,
      serialized,
      { kind: "permission-review" },
      contextFor(options?.signal),
    );
    if (prepared.changed) throw new ReviewPromptChanged();
    return models.classify(model, snapshot, options);
  };
  return gateway;
}
