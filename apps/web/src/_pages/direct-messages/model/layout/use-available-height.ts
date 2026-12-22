import { useLayoutEffect, useRef, useState } from "react";

/** Определяет доступную высоту области переписки. */
function useAvailableHeight() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();

  useLayoutEffect(() => {
    const element = containerRef.current;

    if (!element) {
      return;
    }

    const updateHeight = () => {
      const top = element.getBoundingClientRect().top + window.scrollY;

      setHeight(Math.max(0, window.innerHeight - top));
    };

    updateHeight();

    window.addEventListener("resize", updateHeight);

    return () => {
      window.removeEventListener("resize", updateHeight);
    };
  }, []);

  return { containerRef, height };
}

export { useAvailableHeight };
