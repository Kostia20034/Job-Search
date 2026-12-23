/*
 * The extension's small window
 *
 * In plain words: what the user sees after clicking the extension's icon in Chrome: "Fill this
 * page", "I submitted this" and a few shortcuts.
 */

// The popup: two buttons for the job in the current tab (fill it,
// record it as sent) and quick starts. Lists of jobs live in the app.
const $ = id => document.getElementById(id);
let tab = null;
// The job the extension last opened or filled in this tab (the page
// may have changed to a thanks page since)
let filledHere = null;
let leverApp = null;
// Jobs the shortcut buttons can open
let readyIds = [];
let newWorkday = [];
// Company, title and place read from the page (job-info.js)
let pageJob = null;

// Shows a message at the bottom of the window
const say = text => {
  $("status").textContent = text;
};
// What kind of page is open
const kind = url => {
  const host = url ? new URL(url).hostname : "";
  if (/myworkdayjobs\.com$/.test(host)) return "workday";
  if (/lever\.co$/.test(host)) return "lever";
  if (/greenhouse\.io$/.test(host)) return "greenhouse";
  return /^https?:/.test(url || "") ? "site" : "none";
};

// Explains what the extension can do on this page
function describePage() {
  const k = kind(tab?.url);
  const host = tab?.url && k !== "none" ? new URL(tab.url).hostname.replace(/^www\./, "") : "";
  const text = {
    workday: "Workday: I fill each step by myself (panel on the page).",
    lever: leverApp
      ? `Lever: ${leverApp.company}, prepared by the app.`
      : "Lever: I fill your details, resume and the questions I can. You press Submit.",
    greenhouse: "Greenhouse: I fill your details, resume and the questions I can. You press Submit.",
    site: watchedSite()
      ? `${watchedSite().name}: apply there yourself, then press "I submitted this". Check the company and title below; they're recorded so the company's emails match.`
      : `${host}: I fill your details, resume and the questions I can.`,
    none: "Open a job application page first."
  }[k];
  $("page").textContent = text;
  $("fillPage").disabled = k === "workday" || k === "none";
  $("submitted").disabled = !filledHere && k === "none";
  // Company and title boxes for a page the app doesn't know yet
  // (empty boxes to type into when the page can't be read)
  $("job").hidden = k !== "site" || Boolean(filledHere);
  if (filledHere) {
    const where = filledHere.company || new URL(filledHere.url).hostname.replace(/^www\./, "");
    $("page").textContent =
      `${text}\nFilled in this tab: ${where}. Sent it? Press "I submitted this", even after the page changed.`;
  }
}

$("fillPage").addEventListener("click", async () => {
  const k = kind(tab?.url);
  if (k === "lever" && leverApp) {
    chrome.runtime.sendMessage({ type: "fill", ids: [leverApp.id] });
    return say("Filling in a new tab…");
  }
  // Lever's job page has no form: its /apply page has
  if (k === "lever" && !/\/apply\/?$/.test(new URL(tab.url).pathname)) {
    const page = new URL(tab.url);
    chrome.runtime.sendMessage(
      {
        type: "fill-lever-page",
        tabId: tab.id,
        url: `${page.origin}${page.pathname.replace(/\/$/, "")}/apply${page.search}`
      },
      () => window.close()
    );
    return;
  }
  try {
    // The form is in a frame from another site: Chrome asks the user
    // once for exactly that site
    if (frameSites.length && !(await chrome.permissions.contains({ origins: frameSites }))) {
      await chrome.permissions.request({ origins: frameSites }).catch(() => false);
    }
    // Every frame: a frame shows the panel only when it holds the form
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      files: ["common.js", "page-fill.js"]
    });
    window.close();
  } catch (error) {
    say(`Can't fill this page: ${error.message}`);
  }
});

$("submitted").addEventListener("click", () => {
  $("submitted").disabled = true;
  const info = $("job").hidden
    ? null
    : { company: $("jobCompany").value.trim(), title: $("jobTitle").value.trim() };
  chrome.runtime.sendMessage({ type: "tab-submitted", url: tab.url, tabId: tab.id, info }, response => {
    say(response?.result || response?.error || "The app did not answer. Is the bot running?");
    if (!response?.result?.startsWith("✅") && !response?.result?.startsWith("✔"))
      $("submitted").disabled = false;
  });
});

$("openApp").addEventListener("click", async () => {
  chrome.tabs.create({ url: "http://127.0.0.1:4317/" });
});

$("openNewWorkday").addEventListener("click", () => {
  say(`Opening ${Math.min(newWorkday.length, 10)} Workday job(s)…`);
  chrome.runtime.sendMessage({ type: "open-workday", urls: newWorkday.slice(0, 10) });
});

$("fillReady").addEventListener("click", () => {
  say("Opening tabs in the background…");
  chrome.runtime.sendMessage({ type: "fill", ids: readyIds });
});

$("save").addEventListener("click", async () => {
  await chrome.storage.local.set({ token: $("token").value.trim() });
  $("token").value = "";
  $("settings").hidden = true;
  load();
});

chrome.runtime.onMessage.addListener(message => {
  if (message.type === "status") say(message.text);
});

// Asks the app which jobs are waiting and updates the buttons
function load() {
  // Lever applications the app prepared (and the one in this tab)
  chrome.runtime.sendMessage({ type: "list" }, response => {
    if (!response || response.error)
      return say(response?.error || "The app is not running. Open it with the desktop icon.");
    const lever = response.list.filter(a => a.platform !== "workday");
    readyIds = lever.filter(a => a.status !== "manual_review").map(a => a.id);
    const posting = tab?.url?.match(/lever\.co\/[^/]+\/([0-9a-f-]{36})/i)?.[1];
    leverApp = posting ? (lever.find(a => a.url.includes(posting)) ?? null) : null;
    describePage();
    $("fillReady").hidden = !readyIds.length;
    $("fillReady").textContent = `Fill prepared Lever jobs (${readyIds.length})`;
    showNothing();
  });

  // New Workday jobs from today's list
  chrome.runtime.sendMessage({ type: "today" }, response => {
    newWorkday = (response?.jobs ?? []).filter(j => j.isNew && j.platform === "workday").map(j => j.url);
    $("openNewWorkday").hidden = !newWorkday.length;
    $("openNewWorkday").textContent = `Open new Workday jobs (${newWorkday.length})`;
    showNothing();
  });
}

// Says "nothing waiting" when there are no shortcuts to show
const showNothing = () => {
  $("nothing").hidden = !$("openNewWorkday").hidden || !$("fillReady").hidden;
};

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { token } = await chrome.storage.local.get("token");
  $("settings").hidden = Boolean(token);
  const { status } = await chrome.storage.session.get("status");
  if (status) say(status);
  describePage();
  chrome.runtime.sendMessage({ type: "tab-job", tabId: tab?.id }, response => {
    filledHere = response?.job ?? null;
    describePage();
  });
  readPageJob();
  readFrameSites();
  showWatch();
  load();
})();

// The job on this page (allowed by the user's click on the extension)
async function readPageJob() {
  if (kind(tab?.url) !== "site") return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["job-info.js"] });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.__jobInfo?.()
    });
    if (!result) return;
    pageJob = result;
    $("jobCompany").value = result.company || "";
    $("jobTitle").value = result.title || "";
    describePage();
  } catch {
    // A page the extension may not read (Chrome's own pages)
  }
}

// Sites of large frames on this page (the application form is often in
// one, e.g. iCIMS inside the company's page). Read when the popup opens,
// so the click can ask Chrome for them at once (Chrome asks only during
// a click).
let frameSites = [];
// Some pages show a form that comes from another website; this finds those sites, so the user can
// allow them
async function readFrameSites() {
  if (kind(tab?.url) !== "site") return;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => [
        ...new Set(
          [...document.querySelectorAll("iframe")]
            .filter(f => {
              const r = f.getBoundingClientRect();
              return r.width > 250 && r.height > 150;
            })
            .map(f => {
              try {
                return new URL(f.src, location.href).origin;
              } catch {
                return "";
              }
            })
            .filter(o => /^https:/.test(o) && o !== location.origin)
        )
      ]
    });
    frameSites = (result || []).map(origin => `${origin}/*`);
  } catch {
    // A page the extension may not read
  }
}

// On Handshake or LinkedIn: the site permission that lets the extension
// see the site's "application submitted / sent" message and record the
// job by itself
const WATCHED = [
  { name: "Handshake", host: /(^|\.)joinhandshake\.com$/, origins: ["https://*.joinhandshake.com/*"] },
  { name: "LinkedIn", host: /(^|\.)linkedin\.com$/, origins: ["https://www.linkedin.com/*"] }
];
// LinkedIn or Handshake, when one of them is open
const watchedSite = () => WATCHED.find(s => s.host.test(tab?.url ? new URL(tab.url).hostname : ""));
// Offers to record applications on that site automatically
async function showWatch() {
  const site = watchedSite();
  if (!site) return;
  $("watch").textContent = `Record ${site.name} applications by themselves`;
  $("watch").hidden = await chrome.permissions.contains({ origins: site.origins });
}
$("watch").addEventListener("click", async () => {
  const site = watchedSite();
  if (!site) return;
  if (!(await chrome.permissions.request({ origins: site.origins })))
    return say(`Not turned on. "I submitted this" still records ${site.name} jobs.`);
  chrome.runtime.sendMessage({ type: "watch-on" });
  $("watch").hidden = true;
  say(`On. Reload the ${site.name} page; after you apply there, the job is recorded by itself.`);
});
