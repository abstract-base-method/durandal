/** The selected value and a trailing window that keeps it visible. */
export class Selection<T> {
  private values: readonly T[] = [];
  private index = 0;

  get selected(): T | undefined {
    return this.values[this.index];
  }

  get position(): string {
    return `${this.index + 1}/${this.values.length}`;
  }

  replace(values: readonly T[], current?: T): void {
    this.values = values;
    this.index = current === undefined ? 0 : Math.max(0, values.indexOf(current));
  }

  move(direction: 1 | -1): void {
    const count = this.values.length;
    if (count) this.index = (this.index + direction + count) % count;
  }

  render(limit: number, row: (value: T, selected: boolean) => string): string[] {
    const start = Math.max(0, this.index - limit + 1);
    return this.values
      .slice(start, start + limit)
      .map((value: T, index: number): string => row(value, index + start === this.index));
  }
}
