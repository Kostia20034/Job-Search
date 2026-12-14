
import { chromium, type Browser } from "playwright";

let browser: Browser | null = null;

export async function startBrowser(): Promise<void> {
    if (!browser) {
        browser = await chromium.launch({
            headless: true
        });
    }
}

export async function readJobPage(url: string): Promise<string> {
    if (!browser) {
        throw new Error("Browser is not started");
    }

    const parsedUrl = new URL(url);

    if (parsedUrl.protocol !== "https:") {
        throw new Error("Unsupported protocol");
    }

    const page = await browser.newPage();

    try {
        const response = await page.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: 30000
        });

        if (!response || !response.ok()) {
            throw new Error(`Webpage error: ${response?.status()}`);
        }

        // Give JavaScript content time to load
        await page.waitForTimeout(1500);

        const text = await page.locator("body").innerText();

        if (text.trim().length < 200) {
            throw new Error("Not enough page content");
        }

        return text.trim();

    } finally {
        await page.close();
    }
}

export async function stopBrowser(): Promise<void> {
    await browser?.close();
    browser = null;
}
