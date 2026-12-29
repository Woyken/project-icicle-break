/**
 * Portrait "rotate your device" guard. Purely CSS-driven: the element is always
 * mounted, but only displayed by
 * `@media (orientation: portrait) and (max-width: 900px)` in app.css.
 */
export default function RotateGuard() {
  return (
    <div
      class="rotate-guard"
      data-testid="rotate-guard"
      role="alertdialog"
      aria-modal="true"
      aria-label="Rotate your device"
    >
      <div class="rotate-phone" aria-hidden="true">
        <span class="rotate-phone-notch" />
        <span class="rotate-phone-arrow">↻</span>
      </div>
      <p class="rotate-title">Turn your device sideways</p>
      <p class="rotate-text">
        Project Icicle Break plays in landscape. Rotate your phone or tablet to continue the
        expedition.
      </p>
    </div>
  );
}
