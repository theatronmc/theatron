export const nodeEnvironment = (): string | undefined => process.env.NODE_ENV;

export const isProduction = (): boolean => nodeEnvironment() === "production";

export const isDevelopment = (): boolean => nodeEnvironment() === "development";

export const logLevel = (): string => process.env.LOG_LEVEL || "info";

export const configuredNodeId = (): string | undefined => process.env.ENGINE_NODE_ID;
