import { useEffect, useState } from "react";

/** Обновляет дату в следующую местную полночь, включая дни перевода часов. */
function useCurrentDate() {
  const [date, setDate] = useState(() => new Date());

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;

    function scheduleMidnight() {
      const now = new Date();
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      timeout = setTimeout(() => {
        setDate(new Date());
        scheduleMidnight();
      }, midnight.getTime() - now.getTime());
    }

    scheduleMidnight();
    return () => clearTimeout(timeout);
  }, []);

  return date;
}

export { useCurrentDate };
