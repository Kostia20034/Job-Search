// Demo account (the app window "Account: Demo"): on job pages, Submit,
// Send and account sign-up are blocked and a banner says so. The
// made-up person's application is filled but never sent. Does nothing
// in the user's own account.
(async () => {
  if (window.__jhDemoGuard) return;
  window.__jhDemoGuard = true;
  const { account } = await chrome.storage.local.get("account");
  if (account !== "demo") return;

  const BLOCKED = /^\s*(submit|send)\b|create account|sign up|register/i;
  const nameOf = el => (el.innerText || el.value || el.getAttribute("aria-label") || "").trim();
  const button = el => el?.closest?.('button, input[type="submit"], input[type="button"], [role="button"], a');

  let bar = null;
  const show = text => {
    if (!bar) {
      bar = document.createElement("div");
      bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:10px 16px;font:600 14px system-ui,sans-serif;color:#fff;background:#c9761a;text-align:center;pointer-events:none";
      (document.body || document.documentElement).appendChild(bar);
    }
    bar.textContent = text;
  };
  const NOTE = "Demo account · made-up person · filled by AI Job Hunter · Submit is blocked";
  const stop = event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    show("🛑 Demo account: this is never submitted.");
    setTimeout(() => show(NOTE), 3000);
  };

  document.addEventListener("click", event => {
    const b = button(event.target);
    if (b && BLOCKED.test(nameOf(b))) stop(event);
  }, true);
  document.addEventListener("submit", event => {
    const by = event.submitter;
    if (!by || BLOCKED.test(nameOf(by)) || !/next|continue|save|search/i.test(nameOf(by))) stop(event);
  }, true);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => show(NOTE));
  else show(NOTE);
})();
