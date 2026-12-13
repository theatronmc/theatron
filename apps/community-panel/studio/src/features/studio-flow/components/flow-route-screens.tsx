"use client";

import dynamic from "next/dynamic";
import { FlowEditorLoading } from "./flow/flow-editor-loading";

export const FlowBookScreen = dynamic(
  () => import("./flow/book/flow-book-screen").then((module) => module.FlowBookScreen),
  { loading: FlowEditorLoading },
);

export const FlowVariablesScreen = dynamic(
  () => import("./flow/variables/flow-variables-screen").then((module) => module.FlowVariablesScreen),
  { loading: FlowEditorLoading },
);

export const QuestStudioScreen = dynamic(
  () => import("./quests/quest-studio-screen").then((module) => module.QuestStudioScreen),
  { loading: FlowEditorLoading },
);

export const ScopedFlowScreen = dynamic(
  () => import("./flow/scoped-flow-screen").then((module) => module.ScopedFlowScreen),
  { loading: FlowEditorLoading },
);

export const ConversationScreen = dynamic(
  () => import("./conversations/conversation-screen").then((module) => module.ConversationScreen),
  { loading: FlowEditorLoading },
);
