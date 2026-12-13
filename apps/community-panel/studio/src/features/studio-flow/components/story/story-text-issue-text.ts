import { useTranslations } from "next-intl";
import { STORY_TEXT_LIMITS, type StoryTextIssue } from "@apeyron-engineering/shared-types";

const ISSUE_KEY = {
  "story-text.too-long": "tooLong",
  "story-text.too-many-references": "tooManyReferences",
  "story-text.unbalanced": "unbalanced",
  "story-text.unknown-context": "unknownContext",
  "story-text.invalid-key": "invalidKey",
  "story-text.variable-missing": "variableMissing",
  "story-text.external-missing": "externalMissing",
  "story-text.boolean-unsupported": "booleanUnsupported",
} as const satisfies Record<StoryTextIssue["code"], string>;

/** Translate known issues and preserve the validator’s message for unknown codes. */
export function useStoryTextIssueText(): (issue: StoryTextIssue) => string {
  const t = useTranslations("StoryTextIssues");
  return (issue) => {
    const key = ISSUE_KEY[issue.code];
    return key ? t(key, { token: issue.token ?? "", limit: STORY_TEXT_LIMITS.refs }) : issue.message;
  };
}
