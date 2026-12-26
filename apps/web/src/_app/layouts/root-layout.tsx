import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import { Suspense } from "react";
import "../styles/globals.css";
import { cn } from "@/shared/lib/utils";
import { NuqsAdapter } from "nuqs/adapters/next/app";

import { ThemeProvider } from "@/_app/api/theme-provider";
import { Toaster } from "@/shared/ui/sonner";
import { AuthProvider } from "@/features/auth";
import { InviteNotificationListener } from "../api/invite-notification-listener";
import { QueryProvider } from "../api/query-provider";
import { RealtimeConnection } from "../api/realtime/realtime-connection";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "синк — командный мессенджер",
    template: "%s · синк",
  },
  description: "Демо-лендинг SaaS на shadcn/ui и Next.js",
};

export function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ru"
      // next-themes ставит класс .dark на <html> до гидрации — разметка
      // сервера и клиента в этом атрибуте расходится намеренно.
      suppressHydrationWarning
      className={cn(
        "h-full",
        "antialiased",
        geistMono.variable,
        "font-sans",
        inter.variable,
      )}
    >
      <body className="flex min-h-full flex-col">
        {/* Тема: класс .dark на <html>, выбор в localStorage["theme"],
            по умолчанию — как в системе. */}
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <NuqsAdapter>
            <QueryProvider>
              <AuthProvider>
                <RealtimeConnection />
                <Suspense fallback={null}>
                  <InviteNotificationListener />
                </Suspense>
                {children}
              </AuthProvider>
            </QueryProvider>
          </NuqsAdapter>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
