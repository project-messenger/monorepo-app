import { Card, CardContent } from "@/shared/ui/card";
import { Typography } from "@/shared/ui/typography";

type LoadingCardProps = {
  /** Текст состояния загрузки. */
  description: string;
};

/** Карточка состояния загрузки: одна строка приглушённого текста. */
function LoadingCard(props: LoadingCardProps) {
  const { description } = props;

  return (
    <Card>
      <CardContent>
        <Typography as="p" className="text-muted-foreground">
          {description}
        </Typography>
      </CardContent>
    </Card>
  );
}

export { LoadingCard };
export type { LoadingCardProps };
