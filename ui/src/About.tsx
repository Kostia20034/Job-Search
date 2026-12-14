// What the app does and doesn't do: shown on the Set up screen (first
// launch) and in Settings. Plain words; keep it in step with the app.
export function AboutApp({ first = false }: { first?: boolean }) {
  return (
    <section className="card about-app">
      <h2>{first ? "Before you start: what this app does" : "What this app does and doesn't do"}</h2>
      <ul>
        <li><b>It runs on your computer.</b> Your profile, resume, answers and applications stay in this app's folder and database. There is no CS Basher server.</li>
        <li><b>AI:</b> to answer application questions and write cover letters, it sends your resume text (everything on it, contact line included), your school, jobs, preferences, links and work-permission answers, the job description and the questions to Groq or Gemini (free AI services, with your own keys). Never your passwords or voluntary answers (gender, race, veteran, disability): the app fills those from your profile itself.</li>
        <li><b>Nothing is sent without your OK.</b> Greenhouse forms are sent only on Autopilot (that's your standing OK, up to the daily limit, with 10 minutes to cancel) or when you press Apply or Send. Workday's Submit is pressed only if you turn that on. Lever and company sites: you always press Submit. Test mode sends nothing at all.</li>
        <li><b>It never makes things up.</b> Answers come from your profile and resume; anything it isn't sure about (work permission, legal questions, things it doesn't know) is left for you.</li>
        <li><b>Gmail is optional and read-only:</b> it reads only verification codes and company replies; it never sends, deletes or stores email text.</li>
        <li><b>Job sites may not like automated applications.</b> Some sites' terms say so. The app fills forms in your own browser and never hides what it is or gets past a "prove you're human" check, but your accounts and applications are yours: use it knowingly.</li>
      </ul>
    </section>
  );
}
