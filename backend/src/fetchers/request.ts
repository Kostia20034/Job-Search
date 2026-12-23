/*
 * How the app introduces itself
 *
 * In plain words: the name the app gives when it reads public job pages. It doesn't pretend to be
 * a person.
 */

// Headers for reading public job pages and job-board APIs. The app says
// who it is: some servers (Workday) refuse a request without a name and
// a language with "429 Too Many Requests" at once.
export const FETCH_HEADERS = {
  "User-Agent": "CS-Basher/1.0 (personal job search app)",
  "Accept-Language": "en-US,en;q=0.8"
};
