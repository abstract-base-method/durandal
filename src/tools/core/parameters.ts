import { bool, int, obj, opt, str } from "@earendil-works/pi-schema";

const path = str({
  minLength: 1,
  description: "Absolute path or path relative to the launch directory.",
});
const range = {
  path,
  startLine: int({ minimum: 1, description: "First line, starting at 1." }),
  endLine: int({ minimum: 1, description: "Last line, inclusive." }),
};
const directory = {
  path,
  recursive: opt(
    bool({ description: "Visit subdirectories. Defaults to false unless maxDepth is set." }),
  ),
  maxDepth: opt(
    int({
      minimum: 1,
      description: "Maximum depth relative to path. Direct children are depth 1.",
    }),
  ),
};

export const parameters = { path, range, directory };
export const rangeSchema = obj(range);
export const directorySchema = obj(directory);
