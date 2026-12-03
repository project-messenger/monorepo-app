const invitationDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** Дата создания приглашения: `2 декабря 2026`. */
function formatInvitationDate(createdAt: string): string {
  const date = new Date(createdAt);

  return Number.isNaN(date.getTime())
    ? createdAt
    : invitationDateFormatter.format(date);
}

export { formatInvitationDate };
