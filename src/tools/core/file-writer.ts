import { textFile } from "./text-file.ts";

type Content = string | ((current: string) => string);

export interface FileWriter {
  write(path: string, content: Content, signal?: AbortSignal): Promise<void>;
}

// Different conversations can edit the same file. Keep each read, transformation,
// and write together, even when a sibling agent is waiting to make another edit.
export class SequentialFileWriter implements FileWriter {
  private tail = Promise.resolve();

  write(path: string, content: Content, signal?: AbortSignal): Promise<void> {
    const result = this.tail.then(async (): Promise<void> => {
      signal?.throwIfAborted();
      const next =
        typeof content === "string" ? content : content(await textFile.read(path, signal));
      signal?.throwIfAborted();
      await textFile.write(path, next);
    });
    // The caller sees the error. A failed edit must not poison subsequent edits.
    this.tail = result.catch((): void => {});
    return result;
  }
}
