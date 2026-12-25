import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ROUTES } from "@/shared/config";

import { ProjectPage } from "./project-page";
import { ProjectRoute } from "./project-route";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const projectId = "6f1c1c3e-0000-4000-8000-000000000002";

describe("ProjectPage", () => {
  it("рендерит заголовок проекта и пояснение заглушки", () => {
    render(<ProjectPage workspaceId={workspaceId} projectId={projectId} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Проект" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Страница проекта скоро появится."),
    ).toBeInTheDocument();
  });

  it("показывает ссылки «Задачи» и «Создать задачу» на маршруты проекта", () => {
    render(<ProjectPage workspaceId={workspaceId} projectId={projectId} />);

    const tasksLink = screen.getByRole("link", { name: "Задачи" });
    const newTaskLink = screen.getByRole("link", { name: "Создать задачу" });

    expect(tasksLink).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectTasks(workspaceId, projectId),
    );
    expect(newTaskLink).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectNewTask(workspaceId, projectId),
    );
    expect(tasksLink).toBeVisible();
    expect(newTaskLink).toBeVisible();
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("ProjectRoute читает params и передаёт их в ProjectPage", async () => {
    const element = await ProjectRoute({
      params: Promise.resolve({ workspaceId, projectId }),
    });

    render(element);

    expect(screen.getByRole("link", { name: "Задачи" })).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectTasks(workspaceId, projectId),
    );
    expect(
      screen.getByRole("link", { name: "Создать задачу" }),
    ).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectNewTask(workspaceId, projectId),
    );
  });
});
