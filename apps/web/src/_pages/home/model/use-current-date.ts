import { useEffect, useRef, useState } from "react";

const MAX_CLOCK_CHECK_DELAY = 60_000;

function formatCurrentDate() {
  // Новый formatter учитывает текущий часовой пояс браузера при смене настроек.
  const date = new Intl.DateTimeFormat("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());
  return date.charAt(0).toUpperCase() + date.slice(1);
}

/** Сверяет местную дату раз в минуту и точно в следующую полночь. */
function useCurrentDate() {
  const [date, setDate] = useState(formatCurrentDate);
  const displayedDate = useRef(date);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;

    function scheduleCheck() {
      const now = new Date();
      const nextChange = new Date(now);
      nextChange.setHours(24, 0, 0, 0);
      timeout = setTimeout(
        () => {
          const current = formatCurrentDate();
          if (displayedDate.current !== current) {
            displayedDate.current = current;
            setDate(current);
          }
          scheduleCheck();
        },
        Math.min(MAX_CLOCK_CHECK_DELAY, nextChange.getTime() - now.getTime()),
      );
    }

    scheduleCheck();
    return () => clearTimeout(timeout);
  }, []);

  return date;
}

export { useCurrentDate };
