import type { LoginFormValues, RegisterFormValues } from "../model/schemas";
import type { AuthMode } from "../model/types";

export function getDefaultValues(
  mode: AuthMode,
): LoginFormValues | RegisterFormValues {
  if (mode === "register") {
    return {
      name: "",
      email: "",
      password: "",
      confirm: "",
    };
  }

  return {
    email: "",
    password: "",
  };
}
