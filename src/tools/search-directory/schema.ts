import { obj, oneOf, str } from "@earendil-works/pi-schema";
import { parameters } from "../core/index.ts";

export const searchSchema = obj({
  ...parameters.directory,
  target: oneOf(["name", "content"]),
  pattern: str({
    maxLength: 4096,
    description: "Regular expression matching a basename or a line of text.",
  }),
});
