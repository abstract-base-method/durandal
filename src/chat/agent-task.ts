import {
  defineTask,
  type NextTaskState,
  SubmissionSettled,
  type TaskDefinition,
} from "@earendil-works/pi-durable";

type Checkpoint = { phase: "wait" };
type State = NextTaskState<Checkpoint, null>;
type Definition = TaskDefinition<null, Checkpoint, null, object>;

const wait: Definition["phases"]["wait"] = async (task, runtime, ctx) => {
  const settled = await runtime.readSignal(SubmissionSettled, "answer", ctx);
  await runtime.commit(
    (): State =>
      settled
        ? { status: "terminal", outcome: { status: "completed", result: null } }
        : {
            status: "sleeping",
            checkpoint: task.state.checkpoint,
            signals: [SubmissionSettled.key("answer")],
          },
    ctx,
  );
};

const abort: Definition["abort"] = async (_task, runtime, ctx) => {
  await runtime.commit((): State => ({ status: "terminal", outcome: { status: "aborted" } }), ctx);
};

// A launched agent belongs to the parent conversation, independently of the tool
// that started it. Stopping the parent still cancels the whole subtree.
const definition: Definition = {
  name: "durandal.agent",
  version: 1,
  initial: (): Checkpoint => ({ phase: "wait" }),
  phases: { wait },
  abort,
};

export const agentTask = defineTask(definition);
