import { ArrowRight } from "lucide-react";

import { Button, buttonVariants } from "@/shared/ui/button";
import { Link } from "@/shared/ui/link";
import { Spinner } from "@/shared/ui/spinner";
import { ROUTES } from "@/shared/config";

export function CreateWorkspaceActions({
  isCreateDisabled,
  isCreating,
}: {
  isCreateDisabled: boolean;
  isCreating: boolean;
}) {
  return (
    <div className="mt-auto flex flex-col gap-3 pt-10">
      <Button
        className="w-full justify-start py-7"
        disabled={isCreateDisabled || isCreating}
        size="app"
        type="submit"
      >
        {isCreating && <Spinner aria-hidden="true" data-icon="inline-start" />}
        {isCreating ? "Создаём пространство…" : "Создать пространство"}
        {!isCreating && (
          <ArrowRight aria-hidden="true" data-icon="inline-end" />
        )}
      </Button>
      <Link
        className={buttonVariants({
          variant: "secondary",
          size: "app",
          className: "w-full justify-start py-7",
        })}
        href={ROUTES.OVERVIEW}
      >
        Пропустить создание
      </Link>
    </div>
  );
}
