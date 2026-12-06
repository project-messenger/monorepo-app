import type {
  LoginData,
  LoginFormValues,
  RegisterData,
  RegisterFormValues,
} from "./schemas";

export type AuthMode = "login" | "register";

export type AuthFormProps =
  | {
      mode: "login";
      onSubmit: (data: LoginData) => void;
    }
  | {
      mode: "register";
      onSubmit: (data: RegisterData) => void;
    };

export type AuthFormValues = LoginFormValues | RegisterFormValues;

export type AuthFormData = LoginData | RegisterData;
