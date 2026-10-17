"use client";

import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";

import { BrandMark } from "../components/BrandMark";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { authApi } from "../lib/api";
import { getErrorMessage } from "../lib/errors";
import { safeReturnPath } from "../lib/navigation";
import { hydrateAppLanguage } from "../i18n";

export function LoginPage() {
  // Apply the browser locale after this Suspense boundary has hydrated.
  useEffect(hydrateAppLanguage, []);
  const { t } = useTranslation();
  const [accessKey, setAccessKey] = useState("");
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const from = safeReturnPath(searchParams.get("next"));

  const loginMutation = useMutation({
    mutationFn: authApi.login,
    onSuccess: (data) => {
      queryClient.setQueryData(["auth", "session"], data);
      router.replace(from);
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    loginMutation.mutate(accessKey);
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-0 text-foreground lg:p-4">
      <main className="relative grid h-dvh w-full max-w-5xl overflow-hidden rounded-none border-0 bg-card shadow-sm lg:h-[calc(100dvh-32px)] lg:max-h-[760px] lg:rounded-[28px] lg:border lg:border-border lg:grid-cols-2">
        <LanguageSwitcher className="absolute right-4 top-4 z-10 lg:right-6 lg:top-6" />
        {/* Brand panel: the one place the primary color gets full stage */}
        <div className="brand-panel hidden lg:flex lg:flex-col lg:justify-between lg:p-12">
          <p className="text-sm font-medium opacity-90">Talent Lab</p>
          <div className="animate-login-hero-enter">
            <p className="font-display text-5xl font-semibold leading-tight tracking-tight">Talent Lab</p>
            <p className="mt-4 max-w-sm text-lg opacity-90">
              {t("智能求职管理平台")}
            </p>
          </div>
          <p className="text-sm opacity-90">{t("上传 PDF 简历，AI 结构化提取，岗位匹配评分")}</p>
        </div>

        <div className="grid place-items-center px-4 py-12">
          <form onSubmit={handleSubmit} className="w-full max-w-sm animate-login-form-enter">
            <BrandMark
              className="mb-6 h-12 w-12 rounded-xl shadow-sm"
              iconClassName="h-5 w-5"
            />
            <h1 className="font-display text-2xl font-semibold tracking-tight">Talent Lab</h1>
          <p className="mt-1 text-sm text-muted-foreground lg:hidden">{t("智能求职管理平台")}</p>
          <label className="mt-8 block text-sm font-medium" htmlFor="access-key">
            {t("访问密钥")}
          </label>
          <Input
            id="access-key"
            value={accessKey}
            onChange={(event) => setAccessKey(event.target.value)}
            type="password"
            autoComplete="current-password"
            className="mt-2 h-11"
          />
          {loginMutation.isError ? <p className="mt-3 text-sm text-destructive animate-fade-in">{getErrorMessage(loginMutation.error)}</p> : null}
          <Button
            type="submit"
            disabled={loginMutation.isPending}
            className="mt-6 h-11 w-full"
          >
            {t(loginMutation.isPending ? "验证中" : "进入工作台")}
          </Button>
        </form>
      </div>
    </main>
    </div>
  );
}
