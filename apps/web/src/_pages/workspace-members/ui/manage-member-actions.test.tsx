import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RemoveMemberButton } from "./remove-member-button";
import { RevokeInvitationButton } from "./revoke-invitation-button";

describe("RemoveMemberButton", () => {
  it("вызывает колбэк удаления", async () => {
    const onClick = vi.fn();
    render(<RemoveMemberButton memberName="Елена Ким" onClick={onClick} />);

    await userEvent.click(
      screen.getByRole("button", { name: "Удалить участника Елена Ким" }),
    );

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("RevokeInvitationButton", () => {
  it("вызывает колбэк отзыва приглашения", async () => {
    const onClick = vi.fn();
    render(
      <RevokeInvitationButton email="daria@orbital.team" onClick={onClick} />,
    );

    await userEvent.click(
      screen.getByRole("button", {
        name: "Отозвать приглашение для daria@orbital.team",
      }),
    );

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
