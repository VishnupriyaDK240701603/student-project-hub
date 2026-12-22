import InboxClient from "./InboxClient";
import { getTypedInboxItemsAction } from "@/server/actions/notifications";

export default async function InboxPage() {
  const result = await getTypedInboxItemsAction();
  return (
    <InboxClient
      initialData={result.success ? result.data ?? null : null}
      initialError={result.success ? null : result.error || "Could not load inbox."}
    />
  );
}
