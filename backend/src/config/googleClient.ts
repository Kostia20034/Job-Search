/*
 * The app's name tag for Google
 *
 * In plain words: tells Google which app is asking when a user connects Gmail. It gives no access
 * to anyone's email.
 */

// The app's registration with Google for "Connect Gmail" (an OAuth
// client of type "Desktop app"). Google treats a desktop app's client
// secret as not secret: it only names the app on Google's sign-in page;
// each user's own access key stays in their backend/.env.
// GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET in .env override it.
export const SHARED_GOOGLE_CLIENT = {
  id: "755663941808-ccfhrnlfag14m5sui6l5a4dmdo6ot53b.apps.googleusercontent.com",
  secret: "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"
};
