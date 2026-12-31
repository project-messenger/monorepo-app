import { describe, expect, it } from "vitest";

import { ROUTES } from "./routes";

describe("ROUTES", () => {
  it("workspaceProjectTasks строит путь списка задач проекта", () => {
    expect(ROUTES.workspaceProjectTasks("ws-1", "prj-2")).toBe(
      "/ws-1/projects/prj-2/tasks",
    );
  });

  it("workspaceProjectNewTask строит путь создания задачи проекта", () => {
    expect(ROUTES.workspaceProjectNewTask("ws-1", "prj-2")).toBe(
      "/ws-1/projects/prj-2/tasks/new",
    );
  });

  it("пути задач не пересекаются с путями проекта и GitHub и не заканчиваются слешем", () => {
    const tasksPath = ROUTES.workspaceProjectTasks("ws-1", "prj-2");
    const newTaskPath = ROUTES.workspaceProjectNewTask("ws-1", "prj-2");
    const projectPath = ROUTES.workspaceProject("ws-1", "prj-2");
    const githubPath = ROUTES.workspaceProjectGithub("ws-1", "prj-2");

    expect(tasksPath).not.toBe(projectPath);
    expect(tasksPath).not.toBe(githubPath);
    expect(newTaskPath).not.toBe(projectPath);
    expect(newTaskPath).not.toBe(githubPath);
    expect(tasksPath.endsWith("/")).toBe(false);
    expect(newTaskPath.endsWith("/")).toBe(false);
  });
});
