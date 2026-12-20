export {
  CreateWorkspacePage as default,
  metadata,
} from "@/_pages/create-workspace";

// Guard скрывает children до проверки сессии, поэтому сегмент не пререндерится.
export const instant = false;
