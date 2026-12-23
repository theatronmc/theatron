import { expect, test } from "bun:test";
import { flowBookHeaderActions, type FlowBookHeaderInput } from "./flow-book-header-actions";

const clean: FlowBookHeaderInput = {
  dirty: false,
  dirtyUnit: null,
  saving: false,
  lifecycle: "clean",
  moveConflictPageId: null,
};
const pageDraft: FlowBookHeaderInput = { ...clean, dirty: true, dirtyUnit: "page", lifecycle: "dirty" };

test("no edits reads as saved and offers reload", () => {
  expect(flowBookHeaderActions(clean)).toEqual({
    status: "saved",
    conflict: false,
    retry: false,
    save: null,
    reload: { latest: false, confirm: false },
  });
});

test("edits read as unsaved and offer to save the page or the structure", () => {
  expect(flowBookHeaderActions(pageDraft)).toEqual({
    status: "unsaved",
    conflict: false,
    retry: false,
    save: { unit: "page", disabled: false },
    reload: null,
  });
  expect(flowBookHeaderActions({ ...pageDraft, dirtyUnit: "book" }).save).toEqual({
    unit: "structure",
    disabled: false,
  });
});

test("saving disables save and offers nothing else", () => {
  expect(flowBookHeaderActions({ ...pageDraft, saving: true, lifecycle: "saving" })).toEqual({
    status: "saving",
    conflict: false,
    retry: false,
    save: { unit: "page", disabled: true },
    reload: null,
  });
});

test("a failed save reads as an error with a retry and keeps save", () => {
  const expected = {
    status: "error",
    conflict: false,
    retry: true,
    save: { unit: "page", disabled: false },
    reload: null,
  } as const;
  expect(flowBookHeaderActions({ ...pageDraft, lifecycle: "save-error" })).toEqual(expected);
});

test("an error with nothing to save leaves the page saved", () => {
  expect(flowBookHeaderActions({ ...clean, lifecycle: "save-error" }).status).toBe("saved");
});

test("a conflict asks before reloading the latest version and blocks save without a retry", () => {
  expect(flowBookHeaderActions({ ...pageDraft, lifecycle: "conflicted" })).toEqual({
    status: "error",
    conflict: true,
    retry: false,
    save: { unit: "page", disabled: true },
    reload: { latest: true, confirm: true },
  });
});

test("a conflict on another page reloads at once without a draft and keeps a later draft saveable", () => {
  const elsewhere = { ...clean, moveConflictPageId: "page-2" };
  expect(flowBookHeaderActions(elsewhere).reload).toEqual({ latest: true, confirm: false });
  expect(flowBookHeaderActions(elsewhere).save?.disabled).toBe(true);
  expect(flowBookHeaderActions({ ...pageDraft, moveConflictPageId: "page-2" }).save?.disabled).toBe(false);
});
