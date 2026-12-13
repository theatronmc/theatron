/** Thin-JAR descriptor protocol and JVM SDK binary contract of the current plugin. A plugin loads only jars built for exactly this ABI. */
export const EXTENSION_RUNTIME_ABI = 7;
/** The ABI of a plugin whose `hello` does not report one: the last ABI before it was reported. */
export const EXTENSION_RUNTIME_ABI_BASELINE = 6;
/** ABIs the engine still admits and delivers; each server receives only the one its plugin runs. */
export const SUPPORTED_EXTENSION_RUNTIME_ABIS = [EXTENSION_RUNTIME_ABI_BASELINE, EXTENSION_RUNTIME_ABI] as const;
