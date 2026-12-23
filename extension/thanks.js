/*
 * "Thank you for applying"
 *
 * In plain words: runs on Lever's thank-you page and tells the app that the application was sent.
 */

// Lever's thanks page appears after the user clicked Submit.
// Tell the extension so the app records the application as submitted.
chrome.runtime.sendMessage({ type: "thanks" });
