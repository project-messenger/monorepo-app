import { ArrowRight } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Link } from "@/shared/ui/link";

export function CreateWorkspaceActions({
  isCreateDisabled,
}: {
  isCreateDisabled: boolean;
}) {
  return (
    <div className="mt-auto flex flex-col gap-3 pt-10">
      <Button
        className="w-full justify-start py-7"
        disabled={isCreateDisabled}
        size="app"
        type="submit"
      >
        Создать и пригласить команду
        <ArrowRight aria-hidden="true" data-icon="inline-end" />
      </Button>
      <Button
        nativeButton={false}
        render={<Link href={"/"} />}
        variant="secondary"
        className="w-full justify-start py-7"
        size="app"
      >
        Пропустить создание
      </Button>
    </div>
  );
}
