import { arr, obj, oneOf, str, union } from "@earendil-works/pi-schema";

const question = str({ minLength: 1, description: "A self-contained question for the user." });
const options = arr(str({ minLength: 1 }), {
  minItems: 1,
  description: "Distinct labels to choose from. Other is provided automatically.",
});

export const questionSchema = union([
  obj({ question, type: oneOf(["text", "number", "boolean"]) }),
  obj({ question, type: oneOf(["multi-choice", "multi-select"]), options }),
]);
