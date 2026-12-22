export abstract class BedrockRelayPorts {
  abstract findBedrockRelayPort(id: string): Promise<number | null>;
  abstract claimBedrockRelayPort(id: string, port: number): Promise<boolean>;
}
