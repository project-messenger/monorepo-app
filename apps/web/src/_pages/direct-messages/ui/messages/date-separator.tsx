import { Separator } from "@/shared/ui/separator";
import { Typography } from "@/shared/ui/typography";

type DateSeparatorProps = {
  label: string;
};

/** Разделитель сообщений по датам. */
function DateSeparator(props: DateSeparatorProps) {
  const { label } = props;

  return (
    <div className="flex flex-col gap-2">
      <Typography
        as="p"
        variant="caption-small"
        className="text-muted-foreground"
      >
        {label}
      </Typography>

      <Separator className="bg-border-subtle" />
    </div>
  );
}

export { DateSeparator };
