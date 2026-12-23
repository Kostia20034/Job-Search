/*
 * The starting point of the website
 *
 * In plain words: puts the app on the page. Everything you see begins in App.tsx.
 */

import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App />);
