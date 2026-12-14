// Lever's thanks page appears after the user clicked Submit.
// Tell the extension so the app records the application as submitted.
chrome.runtime.sendMessage({ type: "thanks" });
