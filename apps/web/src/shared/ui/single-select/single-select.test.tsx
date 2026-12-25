import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SingleSelect } from "./single-select";

const options = [
  { value: "first", label: "Первый" },
  { value: "second", label: "Второй" },
] as const;

describe("SingleSelect", () => {
  it("показывает label выбранной опции", () => {
    render(<SingleSelect options={options} value="second" />);

    expect(screen.getByRole("combobox")).toHaveTextContent("Второй");
  });

  it("показывает выбранный пункт после выбора в неконтролируемом режиме", async () => {
    const user = userEvent.setup();
    render(<SingleSelect options={options} />);

    const trigger = screen.getByRole("combobox");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Второй" }));

    expect(trigger).toHaveTextContent("Второй");
  });

  it("сбрасывает контролируемое значение в undefined", () => {
    const { rerender } = render(
      <SingleSelect options={options} value="second" placeholder="Выберите" />,
    );
    expect(screen.getByRole("combobox")).toHaveTextContent("Второй");

    rerender(
      <SingleSelect
        options={options}
        value={undefined}
        placeholder="Выберите"
      />,
    );

    expect(screen.getByRole("combobox")).toHaveTextContent("Выберите");
    expect(screen.getByRole("combobox")).not.toHaveTextContent("Второй");
  });

  it("показывает placeholder, когда значения нет", () => {
    render(<SingleSelect options={options} placeholder="Выберите" />);

    expect(screen.getByRole("combobox")).toHaveTextContent("Выберите");
  });

  it("вызывает onValueChange со значением выбранной опции", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<SingleSelect options={options} onValueChange={onValueChange} />);

    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Второй" }));

    expect(onValueChange).toHaveBeenCalledWith("second");
  });

  it("disabled блокирует триггер", async () => {
    const user = userEvent.setup();
    render(<SingleSelect options={options} disabled />);

    const trigger = screen.getByRole("combobox");
    await user.click(trigger);

    expect(trigger).toBeDisabled();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it('invalid выставляет aria-invalid="true" на триггере', () => {
    render(<SingleSelect options={options} invalid />);

    expect(screen.getByRole("combobox")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("прокидывает aria-label на триггер", () => {
    render(<SingleSelect options={options} aria-label="Выбор роли" />);

    expect(screen.getByRole("combobox")).toHaveAttribute(
      "aria-label",
      "Выбор роли",
    );
  });
});
