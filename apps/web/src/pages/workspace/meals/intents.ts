import type { LogEntryDto } from "@alimentation/core";
import type { Intent } from "../../../logForm.ts";

/** What each thing a person may do is called on its button, its form and its toast. */
export const INTENT_COPY: Record<
  Intent,
  {
    title: string;
    /** What the button that opens it says. */
    action: string;
    submit: string;
    busy: string;
  }
> = {
  skip: { title: "Skip a meal", action: "Skip a meal", submit: "Skip", busy: "Skipping…" },
  plate: {
    title: "Change a plate",
    action: "Change a plate",
    submit: "Change",
    busy: "Changing…",
  },
  extra: { title: "Add an extra", action: "Add an extra", submit: "Add", busy: "Adding…" },
  join: { title: "Join a special", action: "Join a special", submit: "Join", busy: "Joining…" },
  off: {
    title: "Kitchen off",
    action: "Mark the kitchen off",
    submit: "Mark the kitchen off",
    busy: "Saving…",
  },
};

/** The intent a logged entry came from, so Edit opens the right form. */
export const intentOfEntry = (e: Pick<LogEntryDto, "action">): Intent =>
  e.action === "Leave"
    ? "skip"
    : e.action === "Extra"
      ? "extra"
      : e.action === "Join"
        ? "join"
        : e.action === "Plate"
          ? "plate"
          : "off";
