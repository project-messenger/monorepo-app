export { DirectMessagePage as default } from "@/_pages/direct-message";

// Guard скрывает children до проверки сессии, поэтому сегмент не пререндерится.
export const instant = false;
