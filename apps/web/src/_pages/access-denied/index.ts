import type { Metadata } from "next";

import { ACCESS_DENIED_TITLE } from "./config/messages";
import { AccessDeniedPage } from "./ui/access-denied-page";

const metadata: Metadata = { title: ACCESS_DENIED_TITLE };

export { AccessDeniedPage, metadata };
