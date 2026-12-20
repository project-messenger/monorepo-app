import { InviteRoute } from "@/_pages/invite";

export { metadata } from "@/_pages/invite";

// Страница читает params, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export default InviteRoute;
