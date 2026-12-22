"use client";

import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import {
  ACCESS_DENIED_BACK_ACTION,
  ACCESS_DENIED_DESCRIPTION,
  ACCESS_DENIED_HOME_ACTION,
  ACCESS_DENIED_TITLE,
} from "../config/messages";
import { useAccessDeniedPage } from "../model/use-access-denied-page";

function AccessDeniedPage() {
  const { goBack } = useAccessDeniedPage();
  const homeLink = <Link href={ROUTES.LANDING} role="link" />;

  return (
    <main className="flex min-h-svh items-center justify-center py-6 lg:py-8">
      <Container className="flex justify-center">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <Typography as="h1" variant="heading-section">
              {ACCESS_DENIED_TITLE}
            </Typography>
            <Typography as="p" className="text-muted-foreground">
              {ACCESS_DENIED_DESCRIPTION}
            </Typography>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Button type="button" variant="outline" size="app" onClick={goBack}>
              {ACCESS_DENIED_BACK_ACTION}
            </Button>
            <Button nativeButton={false} render={homeLink} size="app">
              {ACCESS_DENIED_HOME_ACTION}
            </Button>
          </CardContent>
        </Card>
      </Container>
    </main>
  );
}

export { AccessDeniedPage };
