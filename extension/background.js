/*
 * The extension's control room
 *
 * In plain words: runs in the background of Chrome. It connects the web pages with the app on this
 * computer, opens job pages and passes answers along.
 */

// Service worker: talks to the local app API (127.0.0.1 only),
// opens applications in background tabs and fills them. The user
// reviews each tab and clicks Submit; nothing is submitted here.

const APP = "http://127.0.0.1:4317";

// The secret app key, saved when the extension was set up
async function token() {
  const { token } = await chrome.storage.local.get("token");
  if (!token) throw new Error("Set the token in the extension popup first.");
  return token;
}

// Sends a request to the app on this computer
async function api(path, options = {}) {
  const response = await fetch(`${APP}${path}`, {
    ...options,
    headers: {
      "x-job-hunter-token": await token(),
      "content-type": "application/json",
      ...(options.headers || {})
    }
  });
  if (!response.ok) throw new Error(`App API ${path}: ${response.status}`);
  return response;
}

// Lever posting ID from a URL like /company/<uuid>/apply or /thanks
function postingId(url) {
  return new URL(url).pathname.split("/").filter(Boolean)[1] || "";
}

// The user's resume, in a form that can be handed to a web page
async function resumeFile() {
  const response = await api("/api/resume");
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { base64: btoa(binary), name: response.headers.get("x-file-name") || "resume.pdf" };
}

// The job each tab was last opened or filled for: "I submitted this"
// still finds it after Submit moved the tab to a thanks page or a new
// address. { url, id?, company? } per tab, until the tab closes.
// Each tab also gets an id of its own (tabKey): a page whose address
// names no job (SuccessFactors, Handshake) is saved under it.
const newTabKey = () => crypto.randomUUID().replace(/-/g, "").slice(0, 20);

// The app runs in its own app window, which holds no tabs: Chrome puts a
// new tab in a normal window that may sit behind it, so that window is
// brought to the front
async function showTab(tab) {
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

// Remembers which job was opened in which browser tab
async function rememberTab(tabId, job) {
  if (!tabId || !job?.url) return;
  const { tabJobs = {} } = await chrome.storage.session.get("tabJobs");
  tabJobs[tabId] = {
    url: job.url,
    id: job.id ?? null,
    company: job.company ?? null,
    tabKey: tabJobs[tabId]?.tabKey ?? newTabKey()
  };
  await chrome.storage.session.set({ tabJobs });
}

// A page the extension fills: keeps the job the app opened in this tab
// (the page may have moved on to the application form) and returns
// what the app needs to find the application
async function tabRef(tabId, url) {
  const { tabJobs = {} } = await chrome.storage.session.get("tabJobs");
  if (!tabJobs[tabId]) {
    tabJobs[tabId] = { url, id: null, company: null, tabKey: newTabKey() };
    await chrome.storage.session.set({ tabJobs });
  }
  return { jobUrl: tabJobs[tabId].url, tabKey: tabJobs[tabId].tabKey };
}

// The job that belongs to a tab
async function tabJob(tabId) {
  const { tabJobs = {} } = await chrome.storage.session.get("tabJobs");
  return tabJobs[tabId] ?? null;
}

// Forgets a tab after it is closed
async function forgetTab(tabId) {
  const { tabJobs = {} } = await chrome.storage.session.get("tabJobs");
  if (!(tabId in tabJobs)) return;
  delete tabJobs[tabId];
  await chrome.storage.session.set({ tabJobs });
}
chrome.tabs.onRemoved.addListener(tabId => {
  void forgetTab(tabId);
});

// Shows a message in the extension's window
async function setStatus(text) {
  await chrome.storage.session.set({ status: text });
  chrome.runtime.sendMessage({ type: "status", text }).catch(() => {});
}

// Opens one application in a background tab and fills it
async function fillApplication(id, resume) {
  const data = await (await api(`/api/applications/${id}`)).json();
  // Not found in the app: no tab is opened
  if (data.error) throw new Error(data.error);

  const tab = await chrome.tabs.create({ url: data.url, active: false });
  await rememberTab(tab.id, { url: data.url, id, company: data.company });

  // Remember which application each Lever posting belongs to, so the
  // thanks page can be reported back after the user submits
  const { postings = {} } = await chrome.storage.local.get("postings");
  postings[postingId(data.url)] = id;
  await chrome.storage.local.set({ postings });

  await new Promise((resolve, reject) => {
    // Stops waiting when the page hasn't loaded after 30 seconds
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Page took too long to load"));
    }, 45000);

    // Starts the filler as soon as the page has loaded
    function listener(tabId, info) {
      if (tabId === tab.id && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });

  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["common.js", "lever-fill.js"] });

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (data, resume) => window.__jobHunterFill(data, resume),
    args: [data, resume]
  });

  return { company: data.company, ...(result?.result || { error: "No result from the page" }) };
}

// Fills several applications, one after another, and reports on each
async function fillMany(ids) {
  const resume = await resumeFile();
  const lines = [];

  for (const [index, id] of ids.entries()) {
    await setStatus(`Filling ${index + 1} of ${ids.length}…`);

    try {
      const r = await fillApplication(id, resume);
      lines.push(
        r.error
          ? `❌ ${r.company}: ${r.error}`
          : `${r.missing ? "✏️" : "✅"} ${r.company}: ${r.filled} filled${r.missing ? `, ${r.missing} still empty` : ""}`
      );
    } catch (error) {
      lines.push(`❌ #${id}: ${error.message}`);
    }
  }

  await setStatus(`Done. Check each tab and click Submit.\n${lines.join("\n")}`);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "list") {
    api("/api/open")
      .then(r => r.json())
      .then(list => sendResponse({ list }))
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  // Popup: "I submitted this" for the job in the current tab
  // (the job filled in that tab, when the page has changed since)
  // "I submitted this" (popup), or Handshake's own "submitted" message
  // (applied-watch.js, from the tab itself). `info`: company and title read
  // from the page, for a job the app doesn't know yet
  const siteApplied = message.type === "site-applied" && sender.tab?.id;
  if (message.type === "tab-submitted" || siteApplied) {
    const tabId = siteApplied ? sender.tab.id : message.tabId;
    const url = siteApplied ? sender.tab.url : String(message.url ?? "");
    (async () => {
      const job = Number.isInteger(tabId) ? await tabJob(tabId) : null;
      const result = await (
        await api("/api/tab/submitted", {
          method: "POST",
          body: JSON.stringify({
            url,
            applicationId: job?.id ?? null,
            jobUrl: job?.url ?? null,
            tabKey: job?.tabKey ?? null,
            info: message.info ?? null
          })
        })
      ).json();
      if (/^[✅✔]/.test(result.result || "")) await forgetTab(tabId);
      if (siteApplied)
        await setStatus(
          `${new URL(url).hostname.replace(/^www\./, "")}: ${result.result || result.error || "not recorded"}`
        );
      return result;
    })()
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  // The user allowed Handshake or LinkedIn in the popup
  if (message.type === "watch-on") {
    registerWatchers().then(
      () => sendResponse({ ok: true }),
      error => sendResponse({ error: error.message })
    );
    return true;
  }

  // Popup: the job last filled in a tab
  if (message.type === "tab-job") {
    tabJob(message.tabId)
      .then(job => sendResponse({ job }))
      .catch(() => sendResponse({ job: null }));
    return true;
  }

  // Popup: today's jobs on Workday and company sites
  if (message.type === "today") {
    api("/api/jobs/today")
      .then(r => r.json())
      .then(jobs => sendResponse({ jobs }))
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  // Open a company-site job in a new tab. Ashby pages (allowed in the
  // manifest) are filled as soon as they load; other sites wait for
  // the user's "Fill this page" click
  if (message.type === "open-site") {
    if (!/^https:\/\//.test(String(message.url))) return false;
    chrome.tabs
      .create({ url: message.url, active: true })
      .then(async tab => {
        await showTab(tab);
        await rememberTab(tab.id, { url: message.url });
        if (new URL(message.url).hostname === "jobs.ashbyhq.com") fillWhenLoaded(tab.id);
        sendResponse({ ok: true });
      })
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  // Popup: a Lever job page; its form is one page further
  if (
    message.type === "fill-lever-page" &&
    Number.isInteger(message.tabId) &&
    /^https:\/\/jobs(?:\.eu)?\.lever\.co\//.test(String(message.url))
  ) {
    fillWhenLoaded(message.tabId);
    chrome.tabs.update(message.tabId, { url: message.url }).then(
      () => sendResponse({ ok: true }),
      error => sendResponse({ error: error.message })
    );
    return true;
  }

  if (message.type === "fill") {
    fillMany(message.ids).catch(error => setStatus(`Error: ${error.message}`));
    sendResponse({ started: true });
    return false;
  }

  // Workday script (content script on *.myworkdayjobs.com)
  const workday = {
    "wd-account": () =>
      api(`/api/workday/account?host=${encodeURIComponent(message.host)}`).then(r => r.json()),
    "wd-profile": () => api("/api/workday/profile").then(r => r.json()),
    "wd-managed": () =>
      chrome.storage.session
        .get("workdayTabs")
        .then(({ workdayTabs = [] }) => ({ managed: workdayTabs.includes(sender.tab.id) })),
    "wd-resume": () => resumeFile(),
    "wd-log": () =>
      api("/api/workday/log", {
        method: "POST",
        body: JSON.stringify({ url: message.url, step: message.step, fields: message.fields })
      }).then(() => ({ ok: true })),
    "wd-answers": () =>
      rememberTab(sender.tab.id, { url: message.url })
        .then(() =>
          api("/api/workday/answers", {
            method: "POST",
            body: JSON.stringify({ url: message.url, title: message.title, questions: message.questions })
          })
        )
        .then(r => r.json()),
    // With Gmail connected: open the verification link Workday emailed after
    // Create Account in a background tab, then close it
    "wd-verify": async () => {
      const host = new URL(sender.tab.url).hostname;
      const result = await (
        await api(
          `/api/workday/verify-link?host=${encodeURIComponent(host)}&since=${Number(message.since) || 0}`
        )
      ).json();
      if (!result.link) return result;
      const link = new URL(result.link);
      if (link.protocol !== "https:" || link.hostname !== host)
        return { error: "Unexpected verification link" };
      const tab = await chrome.tabs.create({ url: link.toString(), active: false });
      await new Promise(resolve => {
        const timer = setTimeout(done, 30000);
        function done() {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
        function listener(tabId, info) {
          if (tabId === tab.id && info.status === "complete") setTimeout(done, 2000);
        }
        chrome.tabs.onUpdated.addListener(listener);
      });
      await chrome.tabs.remove(tab.id).catch(() => {});
      return { verified: true };
    },
    // Confirmation after the user's Submit: matched by job URL
    "submitted-url": () =>
      api("/api/applications/submitted", {
        method: "POST",
        body: JSON.stringify({ confirmationUrl: message.url })
      }).then(r => r.json())
  }[message.type];

  if (workday && sender.tab && /\.myworkdayjobs\.com$/.test(new URL(sender.tab.url).hostname)) {
    workday()
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  // "Fill this page" (page-fill.js) on any company career site; only
  // injected into a tab when the user clicks the button
  const page = {
    "pg-profile": () => api("/api/workday/profile").then(r => r.json()),
    "pg-resume": () => resumeFile(),
    "pg-answers": () =>
      tabRef(sender.tab.id, message.url)
        .then(ref =>
          api("/api/page/answers", {
            method: "POST",
            body: JSON.stringify({
              url: message.url,
              title: message.title,
              questions: message.questions,
              ref
            })
          })
        )
        .then(r => r.json())
        .then(async result => {
          // "I submitted this" then means this job, not the page that led here
          if (
            result.id &&
            /^https:\/\/(?:(?:job-)?boards(?:\.eu)?\.greenhouse\.io|jobs(?:\.eu)?\.lever\.co)\//.test(
              message.url
            )
          ) {
            await rememberTab(sender.tab.id, { url: message.url, id: result.id, company: result.company });
          }
          return result;
        }),
    "pg-cover": () =>
      tabRef(sender.tab.id, message.url)
        .then(ref =>
          api("/api/page/cover-letter", {
            method: "POST",
            body: JSON.stringify({ url: message.url, title: message.title, ref })
          })
        )
        .then(r => r.json()),
    "pg-log": () =>
      tabRef(sender.tab.id, message.url)
        .then(ref =>
          api("/api/page/log", {
            method: "POST",
            body: JSON.stringify({ url: message.url, fields: message.fields, ref })
          })
        )
        .then(() => ({ ok: true })),
    "pg-report": () =>
      api("/api/page/report", {
        method: "POST",
        body: JSON.stringify({
          url: message.url,
          id: message.id,
          fields: message.fields,
          unseen: message.unseen,
          finished: message.finished,
          structure: message.structure
        })
      }).then(r => r.json()),
    "pg-submitted": () =>
      tabRef(sender.tab.id, message.url)
        .then(ref =>
          api("/api/page/submitted", {
            method: "POST",
            body: JSON.stringify({ url: message.url, ref })
          })
        )
        .then(r => r.json())
  }[message.type];

  // Greenhouse form (greenhouse-fill.js, also inside a company page's
  // frame): what the app prepared, and the thanks after Submit
  const greenhouseFrame = (() => {
    try {
      return /^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/.test(new URL(sender.url).hostname);
    } catch {
      return false;
    }
  })();
  if (greenhouseFrame && sender.tab && message.type === "gh-data") {
    api(`/api/greenhouse/data?url=${encodeURIComponent(sender.url)}`)
      .then(r => r.json())
      .then(async data => {
        if (data?.id)
          await rememberTab(sender.tab.id, { url: sender.url, id: data.id, company: data.company });
        return data;
      })
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }
  if (greenhouseFrame && sender.tab && message.type === "gh-submitted") {
    api("/api/greenhouse/submitted", { method: "POST", body: JSON.stringify({ url: sender.url }) })
      .then(r => r.json())
      .then(result => {
        if (result.ok) setStatus(`🎉 Recorded as submitted (#${result.id}).`);
        sendResponse(result);
      })
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  // Any filler: answers the user typed where the extension left a
  // question empty (learned by the app for next time)
  if (message.type === "learn" && sender.tab) {
    api("/api/learn", {
      method: "POST",
      body: JSON.stringify({ url: message.url, answers: message.answers })
    })
      .then(r => r.json())
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  if (page && sender.tab) {
    page()
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ error: error.message }));
    return true;
  }

  // Popup: open Workday applications (filled by the Workday script)
  if (message.type === "open-workday") {
    (async () => {
      const jobs = message.next
        ? await (await api(`/api/workday/next?limit=${message.next}`, { method: "POST" })).json()
        : message.urls
            .filter(url => {
              try {
                return new URL(url).hostname.endsWith(".myworkdayjobs.com");
              } catch {
                return false;
              }
            })
            .map(url => ({ url }));
      // Tabs the extension opened may be clicked through (Apply, Sign In)
      const { workdayTabs = [] } = await chrome.storage.session.get("workdayTabs");
      // One job from Apply opens in front; a batch opens behind
      const inFront = !message.next && jobs.length === 1;
      for (const job of jobs) {
        const tab = await chrome.tabs.create({ url: job.url, active: inFront });
        if (inFront) await showTab(tab);
        await rememberTab(tab.id, { url: job.url });
        workdayTabs.push(tab.id);
      }
      await chrome.storage.session.set({ workdayTabs: workdayTabs.slice(-50) });
      await setStatus(
        jobs.length
          ? `Opened ${jobs.length} Workday job(s). In each tab: Apply → Apply Manually; the extension fills each step.`
          : "No new Workday jobs."
      );
    })().catch(error => setStatus(`Error: ${error.message}`));
    sendResponse({ started: true });
    return false;
  }

  // Lever's thanks page after the user clicked Submit
  if (message.type === "thanks" && sender.tab?.url) {
    (async () => {
      const { postings = {} } = await chrome.storage.local.get("postings");
      let id = postings[postingId(sender.tab.url)];

      if (id) {
        await api(`/api/applications/${id}/submitted`, {
          method: "POST",
          body: JSON.stringify({ confirmationUrl: sender.tab.url })
        });
      } else {
        // A tab the extension did not open: the app finds the
        // application from the link
        const response = await api("/api/applications/submitted", {
          method: "POST",
          body: JSON.stringify({ confirmationUrl: sender.tab.url })
        }).catch(() => null);
        id = response ? (await response.json()).id : null;
        if (!id) {
          await setStatus(
            "Submitted a job the app does not know. Add it in the app: Applications → 'Applied to jobs without the app?'."
          );
          return;
        }
      }

      delete postings[postingId(sender.tab.url)];
      await chrome.storage.local.set({ postings });
      await setStatus(`🎉 Recorded as submitted (#${id}).`);
    })().catch(error => setStatus(`Could not record submission: ${error.message}`));
    return false;
  }

  return false;
});

// Runs "Fill this page" in a tab once it has loaded (at most 30 s)
function fillWhenLoaded(tabId) {
  const timer = setTimeout(() => chrome.tabs.onUpdated.removeListener(listener), 30000);
  function listener(id, info) {
    if (id !== tabId || info.status !== "complete") return;
    clearTimeout(timer);
    chrome.tabs.onUpdated.removeListener(listener);
    // Ashby draws the form after load
    setTimeout(
      () =>
        chrome.scripting
          .executeScript({ target: { tabId, allFrames: true }, files: ["common.js", "page-fill.js"] })
          .catch(error => console.warn("Fill this page failed:", error.message)),
      2500
    );
  }
  chrome.tabs.onUpdated.addListener(listener);
}

// Handshake's watcher runs only once the user allowed the site (popup
// button, optional permission); registered again when Chrome starts
// Sites where applied-watch.js records jobs the user applied to on the
// site itself, each once the user allowed it in the popup. Registered
// again at every start (an older version named the script handshake.js).
const WATCHED = { handshake: "https://*.joinhandshake.com/*", linkedin: "https://www.linkedin.com/*" };
// Turns on the LinkedIn and Handshake script, only where the user allowed it
async function registerWatchers() {
  for (const [id, origin] of Object.entries(WATCHED)) {
    if ((await chrome.scripting.getRegisteredContentScripts({ ids: [id] })).length)
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    if (!(await chrome.permissions.contains({ origins: [origin] }))) continue;
    await chrome.scripting.registerContentScripts([
      { id, matches: [origin], js: ["job-info.js", "applied-watch.js"], runAt: "document_idle" }
    ]);
  }
}
chrome.runtime.onStartup.addListener(() => {
  registerWatchers().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  registerWatchers().catch(() => {});
});
