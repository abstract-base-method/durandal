import type { DirectoryEntry } from "./directory.ts";

const MAX_RESULT_BYTES = 4 * 1024 * 1024;

export class DirectoryResults {
  private readonly rows: string[] = [];
  private bytes = 2;

  append(row: DirectoryEntry): void {
    const json = JSON.stringify(row);
    const bytes = Buffer.byteLength(json) + (this.rows.length ? 1 : 0);
    if (this.bytes + bytes > MAX_RESULT_BYTES)
      throw new Error(`Directory results exceed ${MAX_RESULT_BYTES} serialized bytes.`);
    this.bytes += bytes;
    this.rows.push(json);
  }

  json(): string {
    return `[${this.rows.join(",")}]`;
  }
}
