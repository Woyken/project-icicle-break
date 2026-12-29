import { Show } from "solid-js";
import { connectionBannerText } from "../state/netHelpers";
import { connectionIssue, systemModal } from "../state/netState";

/**
 * Non-blocking connection banner ("reconnecting…" / "connection lost…") shown
 * while a guest's room link is unhealthy. Blocking problems use SystemModal.
 */
export default function NetBanner() {
  return (
    <Show when={!systemModal() ? connectionBannerText(connectionIssue()) : null}>
      {(text) => (
        <div class="net-banner" data-testid="net-banner" role="status" aria-live="polite">
          <span class="net-banner-dot" aria-hidden="true" />
          <span>{text()}</span>
        </div>
      )}
    </Show>
  );
}
