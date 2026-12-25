import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { GithubAccountCard } from "./github-account-card";

const baseProps = {
  workspaceId: "6f1c1c3e-0000-4000-8000-000000000001",
  projectId: "6f1c1c3e-0000-4000-8000-000000000002",
  canLink: true,
};

describe("GithubAccountCard", () => {
  it("не показывает успех подключения без текущей привязки аккаунта", () => {
    render(
      <GithubAccountCard
        {...baseProps}
        viewer={{ githubLogin: null }}
        result="connected"
      />,
    );

    expect(
      screen.queryByText("GitHub-аккаунт подключён."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Подключить GitHub/ }),
    ).toBeInTheDocument();
  });

  it("показывает успех OAuth при текущей привязке аккаунта", () => {
    render(
      <GithubAccountCard
        {...baseProps}
        viewer={{ githubLogin: "octocat" }}
        result="connected"
      />,
    );

    expect(screen.getByText("GitHub-аккаунт подключён.")).toBeInTheDocument();
    expect(screen.getByText("Подключён аккаунт @octocat")).toBeInTheDocument();
  });

  it("показывает ошибку OAuth независимо от текущей привязки", () => {
    render(
      <GithubAccountCard
        {...baseProps}
        viewer={{ githubLogin: null }}
        result="access_denied"
      />,
    );

    expect(
      screen.getByText("Подключение GitHub отменено: доступ не предоставлен."),
    ).toBeInTheDocument();
  });
});
