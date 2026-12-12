export { RegisterPage as default, metadata } from "@/_pages/register";

// Guard скрывает children до проверки сессии, поэтому сегмент не пререндерится.
export const instant = false;
