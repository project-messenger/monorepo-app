export const EMAIL_VERIFICATION_CODE_LENGTH = 6;
export const EMAIL_VERIFICATION_RESEND_DELAY_SECONDS = 60;
export const EMAIL_VERIFICATION_TOAST_OPTIONS = {
  duration: 5000,
  closeButton: true,
} as const;

export const emailVerificationCopy = {
  eyebrow: "Подтверждение аккаунта",
  title: "Подтвердите почту",
  description: "Отправили шестизначный код на",
  changeEmailPrompt: "Неверно указана почта?",
  changeEmail: "Изменить почту",
  privacyNote:
    "Если аккаунт с этой почтой уже есть, вместо кода придёт письмо для входа.",
  codeLabel: "Шестизначный код",
  codePlaceholder: "000000",
  codeHint: "Код действует 15 минут. На ввод кода даётся 3 попытки.",
  codeLengthError: "Код должен содержать ровно 6 цифр.",
  submit: "Подтвердить почту",
  verified: "Почта подтверждена",
  resend: "Отправить код ещё раз",
  resending: "Отправляем…",
  resendCountdown: (time: string) => `Повторная отправка через ${time}`,
  resendSent:
    "Если для этого адреса доступно подтверждение, мы отправили новое письмо.",
  deliveryHint: "Не видите письмо? Проверьте папку «Спам».",
  nextStepTitle: "Ещё один шаг — и вы с командой",
  nextStepDescription:
    "Подтвердите почту, чтобы продолжить. При регистрации по приглашению этот шаг пропускается.",
  invalidCode: "Неверный код. Проверьте его и попробуйте ещё раз.",
  expiredCode:
    "Код больше не действует: истёк срок или закончились попытки. Запросите новый код.",
  invalidCredentials:
    "Пароль больше не подходит. Вернитесь к форме и попробуйте снова.",
  resendError: "Не удалось запросить новый код. Попробуйте ещё раз позже.",
  verifyError: "Не удалось подтвердить код. Попробуйте ещё раз.",
} as const;

export function formatResendCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}
