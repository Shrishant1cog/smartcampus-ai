export function LoadingScreen({
  message = "Loading your SmartCampus workspace…",
}: {
  readonly message?: string;
}) {
  return (
    <div className="stack sc-enter" role="status" aria-live="polite" aria-busy="true">
      <div className="sc-indeterminate-bar" aria-hidden="true">
        <div className="sc-indeterminate-bar__fill" />
      </div>

      <section className="card sc-loading-hero">
        <div className="sc-loading-header">
          <span className="sc-spinner sc-spinner--google" aria-hidden="true" />
          <div>
            <div className="sc-loading-title">SmartCampus AI</div>
            <div className="muted">{message}</div>
          </div>
        </div>
      </section>

      <div className="grid-2">
        <section className="card stack">
          <div className="sc-skeleton sc-skeleton--title" />
          <div className="sc-skeleton sc-skeleton--line" />
          <div className="sc-skeleton sc-skeleton--line sc-skeleton--short" />
        </section>
        <section className="card stack">
          <div className="sc-skeleton sc-skeleton--title" />
          <div className="sc-skeleton sc-skeleton--line" />
          <div className="sc-skeleton sc-skeleton--line sc-skeleton--short" />
        </section>
      </div>
    </div>
  );
}
