const panels = [
  {
    title: "Student",
    items: ["Current and next class", "Relevant notes", "Upcoming academic events"],
  },
  {
    title: "Teacher",
    items: ["Google profile photo", "Semester selector", "Simple dashboard"],
  },
  {
    title: "HOD",
    items: ["Authorized branch only", "Timetable and resources", "Academic events"],
  },
  {
    title: "Admin",
    items: ["Whole platform", "Users and roles", "AI review queue"],
  },
];

export default function Home() {
  return (
    <section className="intro">
      <h1 className="intro__title">SmartCampus AI</h1>
      <p className="intro__lead">
        One backend and one database serving the web client, the mobile client, and the WhatsApp
        channel. Role-scoped access is enforced by the server, never by the interface.
      </p>

      <div className="grid">
        {panels.map((panel) => (
          <article className="card" key={panel.title}>
            <h2 className="card__title">{panel.title}</h2>
            <ul className="card__list">
              {panel.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>

      <p className="intro__note">
        Placeholder shell only — no product features are implemented yet. See <code>AGENTS.md</code>{" "}
        and <code>docs/BUILD_PLAN.md</code>.
      </p>
    </section>
  );
}
