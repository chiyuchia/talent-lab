"use client";

import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";

import { authApi } from "../lib/api";
import { isApiError } from "../lib/errors";
import { hydrateAppLanguage } from "../i18n";
import { Button } from "./ui/button";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  useEffect(hydrateAppLanguage, []);
  const { t } = useTranslation();
  const pathname = usePathname();
  const router = useRouter();
  const sessionQuery = useQuery({
    queryKey: ["auth", "session"],
    queryFn: authApi.session,
    retry: false,
  });
  const unauthorized = sessionQuery.data?.authenticated === false ||
    (isApiError(sessionQuery.error) && sessionQuery.error.status === 401);

  useEffect(() => {
    if (unauthorized) {
      router.replace(`/login?next=${encodeURIComponent(pathname + window.location.search)}`);
    }
  }, [pathname, router, unauthorized]);

  if (sessionQuery.isError && !unauthorized) {
    return (
      <div className="grid min-h-dvh place-items-center bg-background text-foreground">
        <Button onClick={() => void sessionQuery.refetch()}>{t("重试")}</Button>
      </div>
    );
  }
  if (!sessionQuery.data?.authenticated) {
    return <div role="status" className="grid min-h-dvh place-items-center bg-background text-foreground">{t("加载中")}</div>;
  }

  return children;
}
