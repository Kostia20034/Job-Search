/*
 * Web page to plain text
 *
 * In plain words: removes the layout code from a piece of web page and keeps the readable text.
 */

import { load } from "cheerio";

// Line breaks are kept, so paragraphs and lists stay readable
export function htmlToText(html: string): string {
  const $ = load(html);

  $("br").replaceWith("\n");
  $("p, li, h1, h2, h3").append("\n");

  return $.text().trim();
}
