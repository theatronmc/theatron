/** `NODE_ENV` as the process was started with it. */
export const nodeEnvironment = (): string | undefined => process.env.NODE_ENV;

export const isProduction = (): boolean => nodeEnvironment() === "production";

export const isDevelopment = (): boolean => nodeEnvironment() === "development";

export const logLevel = (): string => process.env.LOG_LEVEL || "info";

/** `ENGINE_NODE_ID`, or `undefined` when the operator did not name this process. */
export const configuredNodeId = (): string | undefined => process.env.ENGINE_NODE_ID;
