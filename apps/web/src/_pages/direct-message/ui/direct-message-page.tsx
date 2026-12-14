import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";

const TITLE = "Переписка";
const TEXT = "Страница переписки скоро появится.";

export function DirectMessagePage() {
  return (
    <div className="flex flex-col">
      <div className="border-b border-border-subtle bg-card">
        <Container className="py-6 lg:py-8">
          <Typography as="h1">{TITLE}</Typography>
        </Container>
      </div>
      <Container className="py-6">
        <Typography as="p" variant="body" className="text-muted-foreground">
          {TEXT}
        </Typography>
      </Container>
    </div>
  );
}

export default DirectMessagePage;
