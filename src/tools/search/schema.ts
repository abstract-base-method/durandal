import { obj, oneOf, str } from "@earendil-works/pi-schema";
import { parameters } from "../parameters.ts";

export const searchSchema = obj({
  ...parameters.directory,
  target: oneOf(["name", "content"]),
  pattern: str({ description: "Regular expression matching a basename or a line of text." }),
});
