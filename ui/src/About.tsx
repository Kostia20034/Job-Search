// What the app does and doesn't do: shown on the Set up screen (first
// launch) and in Settings. Short and plain; keep it true to the code.
export function AboutApp({ first = false }: { first?: boolean }) {
  return (
    <section className="card about-app">
      <h2>{first ? "Before you start" : "What this app does and doesn't do"}</h2>

      <h3>🏠 Your data</h3>
      <ul>
        <li>Everything stays on your computer.</li>
        <li>There is no CS Basher server.</li>
      </ul>

      <h3>🤖 What the AI sees</h3>
      <ul>
        <li>Your resume, school, jobs and links.</li>
        <li>Your work-permission answers.</li>
        <li>The job description and the form's questions.</li>
        <li>It goes to Groq or Gemini, with your own free key.</li>
        <li>Never your passwords.</li>
        <li>Never your gender, race, veteran or disability answers.</li>
      </ul>

      <h3>✋ Nothing is sent without your OK</h3>
      <ul>
        <li>Greenhouse: sent on Autopilot, or when you press Apply or Send.</li>
        <li>You get 10 minutes to cancel.</li>
        <li>Workday: only if you turn that on.</li>
        <li>Lever and company sites: you always press Submit.</li>
        <li>Test mode: nothing is sent at all.</li>
      </ul>

      <h3>✅ Honest answers</h3>
      <ul>
        <li>Answers come only from your profile, resume and answers you gave before.</li>
        <li>If it isn't sure, it leaves the question for you.</li>
      </ul>

      <h3>⚠️ Job sites</h3>
      <ul>
        <li>Some sites don't allow automated applications.</li>
        <li>It never skips a "prove you're human" check.</li>
        <li>Your applications go out under your name: use it knowingly.</li>
      </ul>
    </section>
  );
}
