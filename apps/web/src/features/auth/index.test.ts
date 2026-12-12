import { describe, expect, it } from "vitest";

import { EmailVerification, useEmailVerification } from "@/features/auth";

describe("публичный API features/auth", () => {
  it("экспортирует хук и компонент, которые использует история авторизации", () => {
    expect(useEmailVerification).toBeDefined();
    expect(EmailVerification).toBeDefined();
  });
});
