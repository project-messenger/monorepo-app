"use client";

import { AuthGuard, useAuth } from "@/features/auth";
import { SidebarMobile, WorkspaceSidebar } from "@/widgets/workspace-sidebar";
import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";
import {
  MetricCard,
  MetricCardBody,
  MetricCardContext,
  MetricCardLabel,
  MetricCardValue,
} from "@/shared/ui/metric-card";

import { metrics } from "../config/metrics";
import { useCurrentDate } from "../model/use-current-date";

const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
});

function HomeContent() {
  const session = useAuth();
  const date = dateFormatter.format(useCurrentDate());
  const formattedDate = date.charAt(0).toUpperCase() + date.slice(1);

  return (
    <div className="flex min-h-svh min-w-0 flex-col bg-background text-foreground lg:flex-row">
      <WorkspaceSidebar mode="overview" />
      <SidebarMobile mode="overview" />
      <main className="min-w-0 flex-1 py-8">
        <Container className="sm:px-8 lg:px-8">
          <header>
            <Typography
              as="h1"
              variant="heading-page"
              className="wrap-anywhere"
            >
              Добрый день, {session.data?.name}
            </Typography>
            <Typography className="mt-2 text-muted-foreground">
              {formattedDate} · Все ваши проекты в одном месте
            </Typography>
          </header>
          <div className="mt-8 grid gap-[1.375rem] xl:grid-cols-3">
            {metrics.map((metric) => (
              <MetricCard
                key={metric.label}
                variant={metric.variant}
                className="min-h-[7.875rem]"
              >
                <MetricCardValue className="w-12 shrink-0">0</MetricCardValue>
                <MetricCardBody>
                  <MetricCardLabel>{metric.label}</MetricCardLabel>
                  <MetricCardContext>{metric.context}</MetricCardContext>
                </MetricCardBody>
              </MetricCard>
            ))}
          </div>
          <div className="mt-8 rounded-lg border border-border bg-surface p-6">
            <Typography className="text-muted-foreground">
              Остальные виджеты в процессе разработки
            </Typography>
          </div>
        </Container>
      </main>
    </div>
  );
}

function HomePage() {
  return (
    <AuthGuard mode="protected" fullHeight>
      <HomeContent />
    </AuthGuard>
  );
}

export { HomePage };
