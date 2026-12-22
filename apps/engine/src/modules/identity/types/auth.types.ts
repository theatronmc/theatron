import type { InterfaceLanguage } from "@apeyron-engineering/shared-types";

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
}

export interface Principal {
  userId: string;
  email: string;
  role: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  locale: InterfaceLanguage | null;
}
