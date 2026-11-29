import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MemberRoleSelect } from "./member-role-select";

describe("MemberRoleSelect", () => {
  it("показывает текущую роль участника", () => {
    render(
      <MemberRoleSelect
        value="admin"
        memberName="Максим Волков"
        onValueChange={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("combobox", { name: "Роль участника Максим Волков" }),
    ).toHaveTextContent("Администратор");
  });

  it("вызывает колбэк с новой ролью", async () => {
    const onValueChange = vi.fn();
    render(
      <MemberRoleSelect
        value="admin"
        memberName="Максим Волков"
        onValueChange={onValueChange}
      />,
    );

    await userEvent.click(
      screen.getByRole("combobox", { name: "Роль участника Максим Волков" }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Участник" }),
    );

    expect(onValueChange).toHaveBeenCalledWith("member");
  });
});
