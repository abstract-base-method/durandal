import { int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-schema";

export const parameters = obj({
  query: str({ pattern: "\\S", maxLength: 2048 }),
  freshness: opt(
    oneOf(["hour", "day", "week", "month", "year"], {
      description:
        "Require a publication date within the past hour, day, week, 30 days or 365 days.",
    }),
  ),
  limit: opt(int({ minimum: 1, maximum: 20, default: 5 })),
});

export type Search = Static<typeof parameters>;
