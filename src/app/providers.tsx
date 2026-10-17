"use client";

import { useEffect, useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";

import { ErrorBoundary } from "../components/ErrorBoundary";
import { GlobalFeedback } from "../components/GlobalFeedback";
import i18n from "../i18n";
import { createQueryClient } from "../lib/query-client";
import { hydrateTheme } from "../lib/ui-store";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);

  useEffect(() => {
    hydrateTheme();
  }, []);

  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <GlobalFeedback />
        <ErrorBoundary>{children}</ErrorBoundary>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
