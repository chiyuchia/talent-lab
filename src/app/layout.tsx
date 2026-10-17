import type { Metadata } from "next";
import type { ReactNode } from "react";

import "../styles/fonts.css";
import "../styles/index.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: "Talent Lab",
  description: "AI resume analysis and job application workspace",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
