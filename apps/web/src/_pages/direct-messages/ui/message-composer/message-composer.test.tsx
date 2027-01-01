import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MessageComposer } from "./message-composer";

const PLACEHOLDER = "Сообщение…";
const SEND_BUTTON_NAME = "Отправить сообщение";

type TestComposerProps = {
  onSend: () => void;
};

function TestComposer(props: TestComposerProps) {
  const { onSend } = props;
  const [value, setValue] = useState("");

  return (
    <MessageComposer
      placeholder={PLACEHOLDER}
      value={value}
      onValueChange={setValue}
      onSend={onSend}
      canSend
    />
  );
}

describe("MessageComposer", () => {
  it("отображает введённый текст", async () => {
    const user = userEvent.setup();

    render(<TestComposer onSend={vi.fn()} />);

    const textarea = screen.getByRole("textbox", {
      name: PLACEHOLDER,
    });

    await user.type(textarea, "Привет!");

    expect(textarea).toHaveValue("Привет!");
  });

  it("вызывает обработчик при нажатии кнопки отправки", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    render(
      <MessageComposer
        placeholder={PLACEHOLDER}
        value="Привет!"
        onSend={onSend}
        canSend
      />,
    );

    await user.click(screen.getByRole("button", { name: SEND_BUTTON_NAME }));

    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("вызывает обработчик отправки при нажатии Enter", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    render(<TestComposer onSend={onSend} />);

    const textarea = screen.getByRole("textbox", {
      name: PLACEHOLDER,
    });

    await user.type(textarea, "Привет!");
    await user.keyboard("{Enter}");

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(textarea).toHaveValue("Привет!");
  });

  it("добавляет перенос строки при нажатии Shift+Enter", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    render(<TestComposer onSend={onSend} />);

    const textarea = screen.getByRole("textbox", {
      name: PLACEHOLDER,
    });

    await user.type(textarea, "Первая строка");
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    await user.type(textarea, "Вторая строка");

    expect(textarea).toHaveValue("Первая строка\nВторая строка");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("блокирует отправку при canSend=false", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    render(
      <MessageComposer
        placeholder={PLACEHOLDER}
        value=""
        onSend={onSend}
        canSend={false}
      />,
    );

    expect(
      screen.getByRole("button", { name: SEND_BUTTON_NAME }),
    ).toBeDisabled();

    await user.click(screen.getByRole("textbox", { name: PLACEHOLDER }));

    await user.keyboard("{Enter}");

    expect(onSend).not.toHaveBeenCalled();
  });

  it("блокирует поле ввода и кнопку при disabled=true", () => {
    render(
      <MessageComposer
        placeholder={PLACEHOLDER}
        value="Привет!"
        onSend={vi.fn()}
        canSend
        disabled
      />,
    );

    expect(screen.getByRole("textbox", { name: PLACEHOLDER })).toBeDisabled();

    expect(
      screen.getByRole("button", { name: SEND_BUTTON_NAME }),
    ).toBeDisabled();
  });

  it("блокирует кнопку при отсутствии обработчика отправки", () => {
    render(
      <MessageComposer placeholder={PLACEHOLDER} value="Привет!" canSend />,
    );

    expect(
      screen.getByRole("button", { name: SEND_BUTTON_NAME }),
    ).toBeDisabled();
  });

  it("отображает ошибку валидации и связывает её с полем ввода", () => {
    const error = "Сообщение содержит недопустимые символы";

    render(
      <MessageComposer placeholder={PLACEHOLDER} validationError={error} />,
    );

    const textarea = screen.getByRole("textbox", {
      name: PLACEHOLDER,
    });

    expect(screen.getByRole("alert")).toHaveTextContent(error);
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(textarea).toHaveAccessibleDescription(error);
  });

  it("не отправляет сообщение при составном вводе символов", () => {
    const onSend = vi.fn();

    render(<TestComposer onSend={onSend} />);

    fireEvent.keyDown(screen.getByRole("textbox", { name: PLACEHOLDER }), {
      key: "Enter",
      isComposing: true,
    });

    expect(onSend).not.toHaveBeenCalled();
  });

  it("не вызывает повторную отправку при удерживании Enter", () => {
    const onSend = vi.fn();

    render(<TestComposer onSend={onSend} />);

    fireEvent.keyDown(screen.getByRole("textbox", { name: PLACEHOLDER }), {
      key: "Enter",
      repeat: true,
    });

    expect(onSend).not.toHaveBeenCalled();
  });

  it("вызывает обработчик при потере фокуса поля ввода", async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();

    render(<MessageComposer placeholder={PLACEHOLDER} onBlur={onBlur} />);

    await user.click(
      screen.getByRole("textbox", {
        name: PLACEHOLDER,
      }),
    );

    await user.tab();

    expect(onBlur).toHaveBeenCalledOnce();
  });
});
