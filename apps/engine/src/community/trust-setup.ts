import { provisionTrust } from "./provision-trust.ts";

const directory = process.env.COMMUNITY_TRUST_OUTPUT;
const origin = process.env.COMMUNITY_ENGINE_ORIGIN;
if (!directory || !origin) throw new Error("Set COMMUNITY_TRUST_OUTPUT and COMMUNITY_ENGINE_ORIGIN.");
const issuer = await provisionTrust(directory, origin);
console.log("Installation issuer SHA-256", issuer);
