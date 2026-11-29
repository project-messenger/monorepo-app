import type { InviteMemberData } from "./invite-schema";
import { WORKSPACE_ROLE_LABELS } from "./labels";

// Владельца назначают передачей владения, поэтому в списке ролей его нет.
export const ASSIGNABLE_ROLE_ITEMS: {
  value: InviteMemberData["role"];
  label: string;
}[] = [
  { value: "member", label: WORKSPACE_ROLE_LABELS.member },
  { value: "admin", label: WORKSPACE_ROLE_LABELS.admin },
];
