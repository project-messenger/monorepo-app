const replyPluralRules = new Intl.PluralRules("ru-RU");

function formatReplyCount(count: number) {
  switch (replyPluralRules.select(count)) {
    case "one":
      return `${count} ответ`;
    case "few":
      return `${count} ответа`;
    default:
      return `${count} ответов`;
  }
}

export { formatReplyCount };
