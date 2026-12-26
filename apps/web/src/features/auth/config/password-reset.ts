export const PASSWORD_RESET_RESEND_DELAY_SECONDS = 60;

export const passwordResetCopy = {
  eyebrow: "Восстановление доступа",
  returnToLogin: "Вернуться ко входу",
  forgot: {
    title: "Восстановление пароля",
    initialDescription:
      "Введите email, указанный при регистрации. Мы отправим ссылку для сброса пароля.",
    acceptedDescription:
      "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
    emailLabel: "Email",
    emailPlaceholder: "name@example.com",
    submit: "Отправить ссылку",
    resend: "Отправить ещё раз",
    submitting: "Отправляем…",
    resendCountdown: (time: string) => `Отправить ещё раз через ${time}`,
    requestError: "Не удалось отправить письмо. Попробуйте ещё раз",
  },
  reset: {
    title: "Новый пароль",
    passwordLabel: "Новый пароль",
    passwordPlaceholder: "Введите новый пароль",
    submit: "Сохранить пароль",
    submitting: "Сохраняем…",
    requestError: "Не удалось изменить пароль. Попробуйте ещё раз",
    requestSuccess: "Пароль изменён. Войдите с новым паролем.",
    activeSessionSuccess:
      "Пароль для аккаунта из письма изменён. Текущая сессия осталась активной.",
    sessionCheckFailedSuccess:
      "Пароль изменён. Продолжите в приложение или войдите снова.",
    requestUnknown:
      "Не удалось подтвердить результат смены пароля. Попробуйте войти с новым паролем. Если не получится, запросите сброс ещё раз.",
    returnToApp: "Вернуться в приложение",
  },
  invalidLink: {
    title: "Ссылка недействительна",
    alertTitle: "Ссылка больше не работает",
    description:
      "Срок её действия мог истечь или ссылка уже была использована. Запросите новую, чтобы задать пароль.",
    requestNew: "Запросить новую ссылку",
  },
} as const;
