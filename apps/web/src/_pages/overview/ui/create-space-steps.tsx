import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Typography } from "@/shared/ui/typography";

import { overviewSteps } from "../config/steps";

function CreateSpaceSteps() {
  return (
    <>
      <ol className="mt-16 grid gap-6 xl:grid-cols-2 xl:gap-10">
        {overviewSteps.map((step) => (
          <li key={step.title} className="min-w-0">
            <Card className="min-h-[7.6875rem] gap-3 rounded-[0.625rem] border-0 bg-surface px-5 py-4.5">
              <Typography as="h2" variant="heading-subsection">
                {step.title}
              </Typography>
              <Typography variant="body" className="text-muted-foreground">
                {step.lines.map((line) => (
                  <span className="block" key={line}>
                    {line}
                  </span>
                ))}
              </Typography>
            </Card>
          </li>
        ))}
      </ol>
      {/* TODO(KAN-68): экран 04 и его маршрут — отдельная задача. */}
      <Button size="landing" disabled className="mt-6 w-full sm:w-[16.25rem]">
        Создать пространство
      </Button>
    </>
  );
}

export { CreateSpaceSteps };
