import { IsUUID, Matches } from "class-validator";

class LoopbackCallback {
  @Matches(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/oauth\/callback$/)
  redirectUri: string;
}

export class AuthorizeDesktop extends LoopbackCallback {
  @IsUUID()
  expectedUserId: string;

  @Matches(/^[A-Za-z0-9_-]{43}$/)
  codeChallenge: string;

  @Matches(/^[A-Za-z0-9_-]{32,128}$/)
  state: string;
}

export class ExchangeDesktop extends LoopbackCallback {
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  code: string;

  @Matches(/^[A-Za-z0-9._~-]{43,128}$/)
  codeVerifier: string;
}
