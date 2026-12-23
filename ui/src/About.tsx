/*
 * "Before you start"
 *
 * In plain words: tells new users in four points what the app does with their data.
 */

// Shown once, on the Set up screen. Short; keep it true to the code.
export function AboutApp() {
  return (
    <section className="card about-app">
      <h2>Before you start</h2>
      <ul>
        <li>
          <b>Your data stays on your computer.</b> To draft answers, the AI (Groq or Gemini, with your own
          free key) sees your resume, school, jobs, links, work-permission answers and the form's questions.
          Never passwords, gender, race, veteran or disability answers.
        </li>
        <li>
          <b>Nothing is ever sent by the app.</b> The extension fills the form in your browser; you check it
          and press Submit.
        </li>
        <li>
          <b>Honest answers only:</b> from your profile, resume and earlier answers. If it isn't sure, it asks
          you.
        </li>
        <li>
          <b>It's your name:</b> some sites don't allow automated applications. It never skips a "prove you're
          human" check.
        </li>
      </ul>
    </section>
  );
}
