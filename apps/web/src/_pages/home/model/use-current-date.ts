import { useEffect, useRef, useState } from "react";
import { getHomeTime } from "../lib/get-home-time";

const MAX_CLOCK_CHECK_DELAY = 60_000;
const CHANGE_HOURS = [6, 11, 19, 23, 24];

/** Сверяет местное время раз в минуту и точно на границах даты и приветствия. */
function useCurrentDate() {
  const [time, setTime] = useState(() => getHomeTime(new Date()));
  const displayedTime = useRef(time);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;

    function scheduleCheck() {
      const now = new Date();
      const nextChange = new Date(now);
      const nextHour = CHANGE_HOURS.find((hour) => hour > now.getHours()) ?? 24;
      nextChange.setHours(nextHour, 0, 0, 0);
      timeout = setTimeout(
        () => {
          const current = getHomeTime(new Date());
          if (
            displayedTime.current.date !== current.date ||
            displayedTime.current.greeting !== current.greeting
          ) {
            displayedTime.current = current;
            setTime(current);
          }
          scheduleCheck();
        },
        Math.min(MAX_CLOCK_CHECK_DELAY, nextChange.getTime() - now.getTime()),
      );
    }

    scheduleCheck();
    return () => clearTimeout(timeout);
  }, []);

  return time;
}

export { useCurrentDate };
