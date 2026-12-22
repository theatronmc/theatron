/** The Bedrock relay port each server holds, one per live server. */
export abstract class BedrockRelayPorts {
  /** The server's relay port, `null` before one is allocated. */
  abstract findBedrockRelayPort(id: string): Promise<number | null>;
  /** Gives `port` to a server that has none yet. False when another live server holds it. */
  abstract claimBedrockRelayPort(id: string, port: number): Promise<boolean>;
}
