import type { InvitationStatus } from "./types";

export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: "Ожидает",
  expired: "Срок истёк",
  accepted: "Принято",
};
