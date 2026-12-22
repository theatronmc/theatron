export type CaptchaAction = "login" | "register" | "forgot_password" | "resend_verification";

export type CaptchaRejectReason =
  "missing_token" | "refused_by_google" | "action_mismatch" | "hostname_mismatch" | "low_score";

export type CaptchaOutcome =
  { kind: "pass" } | { kind: "reject"; reason: CaptchaRejectReason } | { kind: "unavailable" };

export const CAPTCHA_FAILED_MESSAGE = "Captcha verification failed";

export abstract class CaptchaCheck {
  abstract readonly active: boolean;
  abstract verify(token: unknown, action: CaptchaAction): Promise<CaptchaOutcome>;
}
