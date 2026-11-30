import { describe, expect, it } from "vitest";

import { createInvitation } from "./invitations-stub";

describe("createInvitation", () => {
  it("повторяет ответ бэкенда: id, статус и срок действия ставит сервер", () => {
    const now = new Date("2026-11-30T09:00:00.000Z");

    const invitation = createInvitation(
      { email: "petr@orbital.team", role: "admin" },
      now,
    );

    expect(invitation).toMatchObject({
      email: "petr@orbital.team",
      role: "admin",
      status: "pending",
      invitedAt: "2026-11-30T09:00:00.000Z",
      expiresAt: "2026-12-07T09:00:00.000Z",
    });
    expect(invitation.id).toMatch(/^invitation-\d+$/);
  });

  it("выдаёт разные идентификаторы подряд идущим приглашениям", () => {
    const data = { email: "petr@orbital.team", role: "member" } as const;

    const first = createInvitation(data);
    const second = createInvitation(data);

    expect(first.id).not.toBe(second.id);
  });
});
