import { UnprocessableEntityException } from "@nestjs/common";
import {
  parsePermissionDraft,
  PermissionDraftValidationError,
  type PermissionDraft,
} from "@apeyron-engineering/shared-types";

export function validatePermissionDraft(input: unknown): PermissionDraft {
  try {
    return parsePermissionDraft(input);
  } catch (error) {
    if (error instanceof PermissionDraftValidationError) {
      throw new UnprocessableEntityException({
        message: error.message,
        code: error.code,
      });
    }
    throw error;
  }
}
