/*
 * Noticing applications on LinkedIn and Handshake
 *
 * In plain words: when the user applies directly on one of these sites, this script sees the
 * "application sent" message and lets the app record it.
 */

// Handshake and LinkedIn (each only after the user allowed the site in
// the popup): when the user applies on the site itself (Easy Apply), its
// "application submitted / sent" message records the job with its company
// and title, so the company's emails are matched to it. Nothing is
// clicked or filled here.
(() => {
  if (window.__jobHunterWatch) return;
  window.__jobHunterWatch = true;

  // Messages that mean "your application was sent"
  const SUBMITTED =
    /\b(?:application (?:was |has been )?(?:submitted|sent)|you(?:'ve| have)? (?:successfully )?applied|successfully applied)\b/i;
  const APPLY_BUTTON = /^(?:apply|apply now|quick apply|submit|submit application|send application)$/i;
  const ARMED_FOR = 3 * 60_000;
  let armed = null;

  // The user clicked Apply / Submit: watch for the confirmation for a
  // few minutes, with the job as it is now (the page may change after)
  document.addEventListener(
    "click",
    event => {
      const button = event.target.closest?.('button, [role="button"], a');
      const label = (button?.getAttribute("aria-label") || button?.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!APPLY_BUTTON.test(label)) return;
      const info = window.__jobInfo?.() ?? null;
      if (!info?.company && armed) return;
      armed = {
        info: info?.company ? info : (armed?.info ?? info),
        until: Date.now() + ARMED_FOR,
        key: location.pathname + location.search
      };
    },
    true
  );

  new MutationObserver(records => {
    if (!armed || Date.now() > armed.until) return;
    const said = records
      .flatMap(r => [...r.addedNodes])
      .map(n => n.textContent || "")
      .find(t => SUBMITTED.test(t));
    if (!said) return;
    const done = `jh-recorded:${armed.key}`;
    if (sessionStorage.getItem(done)) return;
    sessionStorage.setItem(done, "1");
    // LinkedIn: "Your application was sent to Acme!" names the company
    const sentTo = said.match(/application was sent to (.{2,80}?)(?:!|\.|$)/i)?.[1]?.trim();
    const info = armed.info?.company || !sentTo ? armed.info : { ...armed.info, company: sentTo };
    armed = null;
    chrome.runtime.sendMessage({ type: "site-applied", info });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
