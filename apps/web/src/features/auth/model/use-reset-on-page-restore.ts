"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

// Экземпляр страницы переживает soft-navigation (кэш роутера) и скрытие
// Activity (cacheComponents): сбрасываем состояние при смене pathname и при
// повторном показе скрытой страницы на том же pathname. Cleanup помечает
// скрытие, следующий setup вызывает сброс. Первый setup состояние не трогает:
// сохранённые initialValues должны пережить монтирование. Чтобы отличить
// скрытие Activity от двойного вызова эффектов в StrictMode (dev), флаг armed
// ставится через microtask после первого закоммиченного setup — cleanup
// StrictMode выполняется синхронно до microtask.
export function useResetOnPageRestore(onReset: () => void) {
  const pathname = usePathname();
  const lastPathnameRef = useRef(pathname);
  const wasHiddenRef = useRef(false);
  const armedRef = useRef(false);

  useEffect(() => {
    const pathnameChanged = pathname !== lastPathnameRef.current;
    lastPathnameRef.current = pathname;
    if (wasHiddenRef.current || pathnameChanged) {
      wasHiddenRef.current = false;
      onReset();
    }
    queueMicrotask(() => {
      armedRef.current = true;
    });
    return () => {
      if (armedRef.current) {
        wasHiddenRef.current = true;
      }
    };
  }, [pathname, onReset]);
}
