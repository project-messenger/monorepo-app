import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ROUTES } from "@/shared/config";

import {
  ACCESS_DENIED_BACK_ACTION,
  ACCESS_DENIED_CODE,
  ACCESS_DENIED_DESCRIPTION,
  ACCESS_DENIED_EYEBROW,
  ACCESS_DENIED_HINT,
  ACCESS_DENIED_HOME_ACTION,
  ACCESS_DENIED_TITLE,
} from "../config/messages";
import { AccessDeniedPage } from "./access-denied-page";

const { backMock, replaceMock } = vi.hoisted(() => ({
  backMock: vi.fn(),
  replaceMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: backMock, replace: replaceMock }),
}));

describe("AccessDeniedPage", () => {
  beforeEach(() => {
    backMock.mockClear();
    replaceMock.mockClear();
    Object.defineProperty(window.history, "length", {
      value: 1,
      configurable: true,
    });
  });

  it("renders the title, description and home link", () => {
    render(<AccessDeniedPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: ACCESS_DENIED_TITLE }),
    ).toBeInTheDocument();
    expect(screen.getByText(ACCESS_DENIED_CODE)).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByText(ACCESS_DENIED_EYEBROW)).toBeVisible();
    expect(screen.getByText(ACCESS_DENIED_DESCRIPTION)).toBeVisible();
    expect(screen.getByText(ACCESS_DENIED_HINT)).toBeVisible();
    expect(
      screen.getByRole("link", { name: ACCESS_DENIED_HOME_ACTION }),
    ).toHaveAttribute("href", ROUTES.LANDING);
  });

  it("goes back when the back button is clicked and history exists", async () => {
    Object.defineProperty(window.history, "length", {
      value: 2,
      configurable: true,
    });
    render(<AccessDeniedPage />);
    const user = userEvent.setup();

    await user.click(
      screen.getByRole("button", { name: ACCESS_DENIED_BACK_ACTION }),
    );

    expect(backMock).toHaveBeenCalledTimes(1);
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("falls back to overview when there is no history", async () => {
    render(<AccessDeniedPage />);
    const user = userEvent.setup();

    await user.click(
      screen.getByRole("button", { name: ACCESS_DENIED_BACK_ACTION }),
    );

    expect(replaceMock).toHaveBeenCalledWith(ROUTES.OVERVIEW);
    expect(backMock).not.toHaveBeenCalled();
  });
});
