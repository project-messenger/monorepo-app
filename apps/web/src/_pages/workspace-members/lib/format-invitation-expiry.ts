const DAY_MS = 24 * 60 * 60 * 1000;

/** Склонение слова «день» по числу: 1 день, 2 дня, 5 дней. */
export function pluralDays(days: number): string {
  const mod100 = Math.abs(days) % 100;
  const mod10 = mod100 % 10;

  if (mod100 >= 11 && mod100 <= 14) {
    return "дней";
  }

  if (mod10 === 1) {
    return "день";
  }

  if (mod10 >= 2 && mod10 <= 4) {
    return "дня";
  }

  return "дней";
}

/**
 * Срок действия приглашения для списка: «действует 7 дней» или «срок истёк».
 * Считает бэкенд (`expiresAt`), фронт только форматирует.
 */
export function formatInvitationExpiry(
  expiresAt: string,
  now: Date = new Date(),
): string {
  const daysLeft = Math.ceil(
    (new Date(expiresAt).getTime() - now.getTime()) / DAY_MS,
  );

  if (daysLeft <= 0) {
    return "срок истёк";
  }

  return `действует ${daysLeft} ${pluralDays(daysLeft)}`;
}
