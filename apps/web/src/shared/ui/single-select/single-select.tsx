"use client";

import { useState } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";

type SingleSelectOption<T extends string = string> = {
  value: T;
  label: string;
};

type SingleSelectProps<T extends string = string> = {
  options: readonly SingleSelectOption<T>[];
  value?: T;
  defaultValue?: T;
  onValueChange?: (value: T) => void;
  placeholder?: string;
  variant?: "default" | "app" | "settings" | "inline";
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  name?: string;
  className?: string;
  onBlur?: () => void;
  "aria-label"?: string;
};

// Единый селект с готовым списком опций, ошибкой и вариантом оформления;
// без обводки — variant="inline". Base UI может отдать null или значение
// вне списка — такие значения игнорируются.
function SingleSelect<T extends string = string>(props: SingleSelectProps<T>) {
  const {
    options,
    value,
    defaultValue,
    onValueChange,
    placeholder,
    variant,
    disabled,
    invalid,
    id,
    name,
    className,
    onBlur,
    "aria-label": ariaLabel,
  } = props;

  const [internalValue, setInternalValue] = useState<T | undefined>(
    defaultValue,
  );
  const currentValue = value ?? internalValue;

  function handleValueChange(next: string | null) {
    const option = options.find((item) => item.value === next);
    if (!option) return;
    setInternalValue(option.value);
    onValueChange?.(option.value);
  }

  return (
    <Select
      items={options}
      value={currentValue}
      disabled={disabled}
      onValueChange={handleValueChange}
    >
      <SelectTrigger
        id={id}
        name={name}
        variant={variant}
        className={className}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        onBlur={onBlur}
        data-slot="single-select"
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export { SingleSelect };
export type { SingleSelectOption, SingleSelectProps };
