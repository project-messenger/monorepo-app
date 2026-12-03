import { workspaceSetupSteps } from "../config/workspace-setup";

export function WorkspaceSetupSteps() {
  return (
    <nav aria-label="Этапы настройки пространства">
      <ol className="flex items-center gap-2 text-caption text-muted-foreground">
        {workspaceSetupSteps.map((step, index) => (
          <li className="flex items-center gap-2" key={step}>
            <span
              aria-current={index === 0 ? "step" : undefined}
              className={index === 0 ? "text-primary" : undefined}
            >
              0{index + 1} {step}
            </span>
            {index < workspaceSetupSteps.length - 1 && (
              <span aria-hidden="true">—</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
