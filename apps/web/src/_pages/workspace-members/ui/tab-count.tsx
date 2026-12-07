import { Typography } from "@/shared/ui/typography";

type TabCountProps = {
  count: number;
  /** Ошибка запроса списка: при ошибке длина — лживый «0», счётчик скрыт. */
  error?: unknown;
};

/** Счётчик у таба: при ошибке запроса скрыт, иначе длина списка врёт. */
function TabCount(props: TabCountProps) {
  const { count, error } = props;

  if (error) {
    return null;
  }

  return (
    <Typography as="span" className="tabular-nums">
      {count}
    </Typography>
  );
}

export { TabCount };
export type { TabCountProps };
