"use client";

import { useState, type SyntheticEvent } from "react";
import { useTranslations } from "next-intl";
import { ArrowRightIcon, LockIcon, MailIcon } from "lucide-react";
import { TextMorph } from "@apeyron-engineering/shared-components/motion";
import { PasswordToggle } from "@/components/auth/password-toggle";
import { AuthAlert, AuthShell } from "@/components/layouts/auth-shell";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { signInError, type SignInError } from "@/app/login/_lib/sign-in-error";
import { useAuth } from "@/lib/auth";

export function LoginForm({ forLauncher }: Readonly<{ forLauncher: boolean }>) {
  const { login } = useAuth();
  const t = useTranslations("Login");
  const common = useTranslations("Common");
  const messages = useTranslations();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SignInError | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await login(String(fields.get("email")), String(fields.get("password")));
    } catch (refusal) {
      setError(signInError(refusal));
      setPending(false);
    }
  }

  return (
    <AuthShell
      title={forLauncher ? t("launcherTitle") : t("title")}
      subtitle={forLauncher ? t("launcherSubtitle") : t("subtitle")}
    >
      <form onSubmit={submit} className="space-y-5">
        <AuthAlert show={error !== null}>{error ? messages(`AuthErrors.${error}`) : ""}</AuthAlert>
        <div className="space-y-4">
          <Field label={common("email")}>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              placeholder={common("emailPlaceholder")}
              leading={<MailIcon />}
              required
            />
          </Field>
          <Field label={common("password")}>
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              leading={<LockIcon />}
              trailing={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword(!showPassword)} />}
              required
            />
          </Field>
        </div>
        <Button type="submit" className="group w-full" size="lg" disabled={pending}>
          <TextMorph text={pending ? t("submitting") : t("submit")} />
          <ArrowRightIcon className="transition-transform group-hover:translate-x-0.5" />
        </Button>
      </form>
    </AuthShell>
  );
}
