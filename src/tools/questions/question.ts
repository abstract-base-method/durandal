import type { Static } from "@earendil-works/pi-schema";
import type { questionSchema } from "./schema.ts";

export type Question = Static<typeof questionSchema>;
