
import { load } from "cheerio";

export function htmlToText(html: string): string {
    const $ = load(html);

    $("br").replaceWith("\n");
    $("p, li, h1, h2, h3").append("\n");

    return $.text().trim();
}
