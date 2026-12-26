function getHomeTime(now: Date) {
  const hour = now.getHours();
  let greeting = "Доброй ночи";
  if (hour >= 6 && hour < 11) greeting = "Доброе утро";
  if (hour >= 11 && hour < 19) greeting = "Добрый день";
  if (hour >= 19 && hour < 23) greeting = "Добрый вечер";

  // Новый formatter учитывает текущий часовой пояс браузера при смене настроек.
  const date = new Intl.DateTimeFormat("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(now);

  return { date: date.charAt(0).toUpperCase() + date.slice(1), greeting };
}

export { getHomeTime };
