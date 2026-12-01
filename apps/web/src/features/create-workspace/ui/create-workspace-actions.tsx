import { ArrowRight } from "lucide-react";

import { Button } from "@/shared/ui/button";

export function CreateWorkspaceActions() {
  return (
    <div className="mt-auto flex flex-col gap-3 pt-10">
      <Button className="w-full justify-start py-7" size="app" type="submit">
        Создать и пригласить команду
        <ArrowRight aria-hidden="true" data-icon="inline-end" />
      </Button>
      <Button
        className="w-full justify-start py-7"
        size="app"
        type="button"
        variant="secondary"
      >
        Пропустить создание
      </Button>
    </div>
  );
}
