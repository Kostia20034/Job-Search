import type { Page, Locator } from "playwright";

const TIMEOUT = 1800;

export async function findDropdown(page: Page, id: string): Promise<Locator> {
  const exact = page.locator(`[id=${JSON.stringify(id)}][role="combobox"]`);
  if (await exact.count() === 1) return exact;
  return page.locator(`[id=${JSON.stringify(`${id}[]`)}][role="combobox"]`);
}

export async function openDropdown(page: Page, id: string): Promise<Locator> {
  const field = await findDropdown(page, id);
  if (await field.count() !== 1) throw new Error(`Dropdown not unique: ${id}`);
  await field.waitFor({ state: "visible", timeout: TIMEOUT });
  const actualId = await field.getAttribute("id", { timeout: TIMEOUT });
  if (!actualId) throw new Error(`Dropdown ID missing: ${id}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (await field.getAttribute("aria-expanded", { timeout: TIMEOUT }) === "true") return field;
      if (attempt === 0) await field.click({ timeout: TIMEOUT });
      else await field.press("ArrowDown", { timeout: TIMEOUT });
      await page.waitForFunction(id => {
        const input = document.getElementById(id);
        if (input?.getAttribute("aria-expanded") === "true") return true;
        const listId = input?.getAttribute("aria-controls") || input?.getAttribute("aria-owns");
        const list = listId ? document.getElementById(listId) : null;
        return !!list && list.getClientRects().length > 0;
      }, actualId, { timeout: 700 });
      return field;
    } catch (error) {
      if (page.isClosed()) throw error;
    }
  }
  throw new Error(`Dropdown did not open: ${id}`);
}

export async function dropdownOptions(page: Page, field: Locator): Promise<Locator> {
  const id = await field.getAttribute("aria-controls", { timeout: TIMEOUT }) ||
    await field.getAttribute("aria-owns", { timeout: TIMEOUT });
  if (id) return page.locator(`[id=${JSON.stringify(id)}]`).getByRole("option");
  // Never select an option from an unrelated open menu.
  const listbox = page.getByRole("listbox");
  if (await listbox.count() !== 1) throw new Error("No unique dropdown listbox");
  return listbox.getByRole("option");
}

export async function closeDropdown(page: Page) {
  if (!page.isClosed()) await page.keyboard.press("Escape").catch(() => {});
}

export async function selectDropdownOption(
  page: Page, id: string, search: string, expected: string | RegExp = search
): Promise<string> {
  try {
    const field = await openDropdown(page, id);
    let option = (await dropdownOptions(page, field)).and(
      page.getByRole("option", { name: expected, exact: typeof expected === "string" })
    );
    const visible = await option.waitFor({ state: "visible", timeout: 350 }).then(() => true, () => false);
    if (!visible) {
      await field.fill(search, { timeout: TIMEOUT });
      if (await field.getAttribute("aria-expanded", { timeout: TIMEOUT }) !== "true") {
        await field.press("ArrowDown", { timeout: TIMEOUT });
      }
      option = (await dropdownOptions(page, field)).and(
        page.getByRole("option", { name: expected, exact: typeof expected === "string" })
      );
    }
    await option.waitFor({ state: "visible", timeout: TIMEOUT });
    if (await option.count() !== 1) throw new Error("Ambiguous dropdown option");
    const label = (await option.innerText({ timeout: TIMEOUT })).replace(/\s+/g, " ").trim();
    if (!label) throw new Error("Empty option label");
    const actualId = await field.getAttribute("id", { timeout: TIMEOUT });
    if (!actualId) throw new Error("Dropdown ID missing");
    await option.click({ timeout: TIMEOUT });
    await page.waitForFunction(({ id, label }) => {
      const input = document.getElementById(id);
      const control = input?.closest(".select__control") || input?.closest(".select");
      const values = Array.from(control?.querySelectorAll(
        ".select__single-value, .select__multi-value__label"
      ) || []).map(el => el.textContent?.replace(/\s+/g, " ").trim());
      if (values.length !== 1 || !values[0]) return false;
      // Phone country selects display only the dial code ("+1")
      // for an option labelled "United States +1".
      return values[0] === label ||
        (/^\+\d{1,4}$/.test(values[0]) && label.endsWith(` ${values[0]}`));
    }, { id: actualId, label }, { timeout: TIMEOUT });
    return label;
  } finally {
    await closeDropdown(page);
  }
}
