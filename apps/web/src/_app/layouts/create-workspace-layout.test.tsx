import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CreateWorkspaceLayout } from "./create-workspace-layout";

describe("CreateWorkspaceLayout", () => {
  it("показывает форму и переключатель темы без ссылки на лендинг", () => {
    render(
      <CreateWorkspaceLayout params={Promise.resolve({})}>
        <h1>Создание пространства</h1>
      </CreateWorkspaceLayout>,
    );

    const main = within(screen.getByRole("main"));
    expect(main.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Создание пространства",
    );
    expect(
      main.getByRole("button", { name: "Переключить тему" }),
    ).toBeInTheDocument();
    expect(
      main.queryByRole("link", { name: /На главную/ }),
    ).not.toBeInTheDocument();
  });
});
