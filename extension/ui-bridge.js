// Runs only on the app's own web UI (http://127.0.0.1:4317). Lets the
// page ask the extension to open jobs (so Workday tabs are filled)
// and shares the app token both ways, so the user never pastes it.

window.addEventListener("message", async event => {
  if (event.source !== window || event.data?.source !== "job-hunter-ui") return;
  const { type, url, id } = event.data;
  const reply = data => window.postMessage({ source: "job-hunter-extension", id, ...data }, location.origin);

  if (type === "hello") {
    const { token } = await chrome.storage.local.get("token");
    reply({ type: "hello", token: token || null });
    return;
  }

  // The app hands over its key (the desktop icon opened it with the
  // key): kept only if the app accepts it, so pasting is never needed
  if (type === "set-token" && typeof event.data.token === "string" && event.data.token.length >= 24) {
    const ok = await fetch("/api/ui/keys", { headers: { "x-job-hunter-token": event.data.token } })
      .then(r => r.ok, () => false);
    if (ok) await chrome.storage.local.set({ token: event.data.token });
    reply({ type: "token-saved", ok });
    return;
  }

  // A Lever application the app prepared: fill it in a new tab
  if (type === "fill-lever" && Number.isInteger(event.data.applicationId)) {
    chrome.runtime.sendMessage({ type: "fill-lever", id: event.data.applicationId });
    reply({ type: "opened" });
    return;
  }

  // Replies only once the extension answered, so the app knows whether
  // a tab really opened (after the extension is reloaded this page's
  // script is cut off from it until the page is reloaded)
  if ((type === "open-workday" || type === "open-site") && typeof url === "string" && url.startsWith("https://")) {
    try {
      const answer = await chrome.runtime.sendMessage(type === "open-workday" ? { type, urls: [url] } : { type, url });
      reply({ type: "opened", ok: Boolean(answer && !answer.error), error: answer?.error ?? null });
    } catch (error) {
      reply({ type: "opened", ok: false, error: String(error?.message || error) });
    }
  }
});

window.postMessage({ source: "job-hunter-extension", type: "ready" }, location.origin);
