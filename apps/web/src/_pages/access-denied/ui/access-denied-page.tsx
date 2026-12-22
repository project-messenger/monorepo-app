"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Link } from "@/shared/ui/link";
import { Logo } from "@/shared/ui/logo";
import { Typography } from "@/shared/ui/typography";

import {
  ACCESS_DENIED_BACK_ACTION,
  ACCESS_DENIED_CODE,
  ACCESS_DENIED_DESCRIPTION,
  ACCESS_DENIED_EYEBROW,
  ACCESS_DENIED_HINT,
  ACCESS_DENIED_HOME_ACTION,
  ACCESS_DENIED_TITLE,
} from "../config/messages";
import { useAccessDeniedPage } from "../model/use-access-denied-page";

function AccessDeniedPage() {
  const { goBack } = useAccessDeniedPage();
  const homeLink = <Link href={ROUTES.LANDING} role="link" />;

  return (
    <main className="relative flex min-h-svh flex-col overflow-hidden bg-auth-story text-auth-story-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-auth-story-card blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 -left-24 h-96 w-96 rounded-full bg-auth-story-accent/10 blur-3xl"
      />
      <header className="relative border-b border-auth-story-muted-foreground/15">
        <Container className="py-6">
          <Logo className="text-auth-story-foreground" />
        </Container>
      </header>
      <div className="relative flex flex-1 items-center py-10 lg:py-16">
        <Container>
          <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-7">
              <Typography
                as="div"
                variant="display-error"
                aria-hidden="true"
                className="text-auth-story-accent select-none"
              >
                {ACCESS_DENIED_CODE}
              </Typography>
            </div>
            <div className="flex flex-col items-start border-t border-auth-story-muted-foreground/20 pt-8 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10 xl:pl-14">
              <Typography
                as="span"
                variant="label-button"
                className="text-auth-story-accent"
              >
                {ACCESS_DENIED_EYEBROW}
              </Typography>
              <Typography
                as="h1"
                variant="display-auth"
                className="mt-4 max-w-md"
              >
                {ACCESS_DENIED_TITLE}
              </Typography>
              <Typography
                as="p"
                variant="subtitle-hero"
                className="mt-5 max-w-md text-auth-story-muted-foreground"
              >
                {ACCESS_DENIED_DESCRIPTION}
              </Typography>
              <Typography
                as="p"
                variant="body-small"
                className="mt-6 max-w-md border-l-2 border-auth-story-muted-foreground/25 pl-4 text-auth-story-muted-foreground"
              >
                {ACCESS_DENIED_HINT}
              </Typography>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="app"
                  onClick={goBack}
                  className="border-auth-story-muted-foreground/30 bg-transparent text-auth-story-foreground hover:bg-auth-story-card hover:text-auth-story-foreground dark:border-auth-story-muted-foreground/30 dark:bg-transparent dark:text-auth-story-foreground dark:hover:bg-auth-story-card"
                >
                  <ArrowLeft data-icon="inline-start" aria-hidden="true" />
                  {ACCESS_DENIED_BACK_ACTION}
                </Button>
                <Button
                  nativeButton={false}
                  render={homeLink}
                  variant="accent"
                  size="app"
                >
                  {ACCESS_DENIED_HOME_ACTION}
                  <ArrowRight data-icon="inline-end" aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>
        </Container>
      </div>
    </main>
  );
}

export { AccessDeniedPage };
