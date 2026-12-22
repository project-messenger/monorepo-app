"use client";

import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import {
  ACCESS_DENIED_ACTION,
  ACCESS_DENIED_DESCRIPTION,
  ACCESS_DENIED_TITLE,
} from "../config/guard-messages";

type AccessDeniedProps = {
  workspaceId: string;
};

function AccessDenied({ workspaceId }: AccessDeniedProps) {
  const membersLink = (
    <Link href={ROUTES.workspaceMembers(workspaceId)} role="link" />
  );

  return (
    <Container className="flex min-h-[30rem] items-center justify-center py-6 lg:py-8">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <Typography as="h1" variant="heading-section">
            {ACCESS_DENIED_TITLE}
          </Typography>
          <Typography as="p" className="text-muted-foreground">
            {ACCESS_DENIED_DESCRIPTION}
          </Typography>
        </CardHeader>
        <CardContent>
          <Button nativeButton={false} render={membersLink} size="app">
            {ACCESS_DENIED_ACTION}
          </Button>
        </CardContent>
      </Card>
    </Container>
  );
}

export { AccessDenied };
