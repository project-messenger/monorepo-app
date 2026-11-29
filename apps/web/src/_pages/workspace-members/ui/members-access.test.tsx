import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { MembersAccess } from "./members-access";

describe("MembersAccess", () => {
  it("по умолчанию показывает участников и счётчики обоих табов", () => {
    render(<MembersAccess />);

    expect(screen.getByRole("tab", { name: /Участники\s*4/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tab", { name: /Приглашения\s*1/ }),
    ).not.toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("Анна Смирнова")).toBeInTheDocument();
    expect(screen.queryByText("Отозвать приглашение")).not.toBeInTheDocument();
  });

  it("переключается на приглашения", async () => {
    render(<MembersAccess />);

    await userEvent.click(screen.getByRole("tab", { name: /Приглашения/ }));

    expect(await screen.findByText("daria@orbital.team")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Отозвать приглашение/ }),
    ).toBeInTheDocument();
  });

  it("добавляет приглашение после отправки формы", async () => {
    const user = userEvent.setup();
    render(<MembersAccess />);

    await user.type(
      screen.getByLabelText("Почта участника"),
      "petr@orbital.team",
    );
    await user.click(screen.getByRole("button", { name: "Отправить" }));
    await user.click(screen.getByRole("tab", { name: /Приглашения/ }));

    expect(await screen.findByText("petr@orbital.team")).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Приглашения\s*2/ }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("меняет роль участника", async () => {
    const user = userEvent.setup();
    render(<MembersAccess />);

    await user.click(
      screen.getByRole("combobox", { name: "Роль участника Елена Ким" }),
    );
    await user.click(
      await screen.findByRole("option", { name: "Администратор" }),
    );

    expect(
      screen.getByRole("combobox", { name: "Роль участника Елена Ким" }),
    ).toHaveTextContent("Администратор");
  });

  it("удаляет участника", async () => {
    const user = userEvent.setup();
    render(<MembersAccess />);

    await user.click(
      screen.getByRole("button", { name: "Удалить участника Илья Орлов" }),
    );

    expect(screen.queryByText("Илья Орлов")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Участники\s*3/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("отзывает приглашение", async () => {
    const user = userEvent.setup();
    render(<MembersAccess />);

    await user.click(screen.getByRole("tab", { name: /Приглашения/ }));
    await user.click(
      screen.getByRole("button", {
        name: "Отозвать приглашение для daria@orbital.team",
      }),
    );

    expect(screen.queryByText("daria@orbital.team")).not.toBeInTheDocument();
  });

  it("после отзыва исходного приглашения новые получают разные идентификаторы", async () => {
    const user = userEvent.setup();
    render(<MembersAccess />);

    await user.type(
      screen.getByLabelText("Почта участника"),
      "petr@orbital.team",
    );
    await user.click(screen.getByRole("button", { name: "Отправить" }));
    await user.click(screen.getByRole("tab", { name: /Приглашения/ }));
    await user.click(
      screen.getByRole("button", {
        name: "Отозвать приглашение для daria@orbital.team",
      }),
    );

    await user.type(
      screen.getByLabelText("Почта участника"),
      "ivan@orbital.team",
    );
    await user.click(screen.getByRole("button", { name: "Отправить" }));

    expect(await screen.findByText("petr@orbital.team")).toBeInTheDocument();
    expect(await screen.findByText("ivan@orbital.team")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Отозвать приглашение для petr@orbital.team",
      }),
    );

    expect(screen.queryByText("petr@orbital.team")).not.toBeInTheDocument();
    expect(screen.getByText("ivan@orbital.team")).toBeInTheDocument();
  });
});
