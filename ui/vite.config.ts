/*
 * Building the website
 *
 * In plain words: settings for Vite, the tool that turns the code in ui/src into the finished
 * website.
 */

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Built into ui/dist and served by the bot's local server
// (http://127.0.0.1:4317). In dev mode, API calls go to that server.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://127.0.0.1:4317" } }
});
