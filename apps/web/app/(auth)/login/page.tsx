export { LoginPage as default, metadata } from "@/_pages/login";

// Guard скрывает children до проверки сессии, поэтому сегмент не пререндерится.
export const instant = false;
