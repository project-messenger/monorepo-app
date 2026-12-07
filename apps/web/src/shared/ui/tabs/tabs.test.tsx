import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

function VerticalTabs() {
  return (
    <Tabs orientation="vertical" defaultValue="chats">
      <TabsList>
        <TabsTrigger value="chats">Чаты</TabsTrigger>
        <TabsTrigger value="tasks">Задачи</TabsTrigger>
      </TabsList>
      <TabsContent value="chats">Список чатов</TabsContent>
      <TabsContent value="tasks">Список задач</TabsContent>
    </Tabs>
  );
}

describe("Tabs", () => {
  it("passes orientation to Base UI", () => {
    render(<VerticalTabs />);

    expect(screen.getByRole("tablist")).toHaveAttribute(
      "aria-orientation",
      "vertical",
    );
  });

  it("in vertical mode, switch with the down arrow", async () => {
    render(<VerticalTabs />);

    await userEvent.click(screen.getByRole("tab", { name: "Чаты" }));
    await userEvent.keyboard("{ArrowDown}");

    expect(screen.getByRole("tab", { name: "Задачи" })).toHaveFocus();
  });

  it("filled variant marks the active tab with the primary pill", async () => {
    render(
      <Tabs defaultValue="members">
        <TabsList variant="filled">
          <TabsTrigger value="members">Участники</TabsTrigger>
          <TabsTrigger value="invitations">Приглашения</TabsTrigger>
        </TabsList>
        <TabsContent value="members">Список участников</TabsContent>
        <TabsContent value="invitations">Список приглашений</TabsContent>
      </Tabs>,
    );

    const list = screen.getByRole("tablist");
    expect(list).toHaveAttribute("data-variant", "filled");

    const members = screen.getByRole("tab", { name: "Участники" });
    const invitations = screen.getByRole("tab", { name: "Приглашения" });
    expect(members).toHaveAttribute("data-active");
    expect(members.className).toContain("data-active:bg-primary");
    expect(invitations.className).toContain("data-active:bg-primary");

    await userEvent.click(invitations);
    expect(invitations).toHaveAttribute("data-active");
    expect(members).not.toHaveAttribute("data-active");
    expect(screen.getByText("Список приглашений")).toBeInTheDocument();
  });
});
