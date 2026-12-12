import { workspaceSetupSteps } from "../config/workspace-setup";

export function WorkspaceSetupSteps() {
  return (
    <nav aria-label="Этапы настройки пространства">
      <ol className="flex items-center gap-2 text-caption text-muted-foreground">
        {workspaceSetupSteps.map((step, index) => {
          const isCurrentStep = index === 0;
          const isLastStep = index === workspaceSetupSteps.length - 1;

          return (
            <li className="flex items-center gap-2" key={step}>
              <span
                aria-current={isCurrentStep ? "step" : undefined}
                className={isCurrentStep ? "text-primary" : undefined}
              >
                0{index + 1} {step}
              </span>
              {!isLastStep && <span aria-hidden="true">—</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
