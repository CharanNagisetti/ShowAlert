export async function prepareSeatPage(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForPage(page);
  await openAccessibilityDialog(page);
}

export async function readCategories(page) {
  await page.waitForSelector("select#category-select", { state: "visible" });
  return readSelectOptions(page, "select#category-select");
}

export async function readRows(page, category) {
  await selectOption(page, "select#category-select", category);
  await page.waitForSelector("select#row-select", { state: "visible" });
  return readSelectOptions(page, "select#row-select");
}

export async function scrapeAvailability(page, monitor) {
  await page.reload({ waitUntil: "domcontentloaded" }).catch(() => page.goto(monitor.url, { waitUntil: "domcontentloaded" }));
  await waitForPage(page);
  await openAccessibilityDialog(page);
  await selectOption(page, "select#category-select", monitor.category);

  const range = parseRange(monitor.seatRange);
  const counts = {};
  const totalSeatsInRange = {};

  for (const row of monitor.rows) {
    await selectOption(page, "select#row-select", row);
    await page.waitForSelector("tbody tr");
    const seats = await page.locator("tbody tr").evaluateAll((trs) =>
      trs.map((tr) => {
        const cells = Array.from(tr.querySelectorAll("td")).map((td) => td.textContent?.trim() ?? "");
        return { number: cells[0] ?? "", status: cells[1] ?? "" };
      })
    );

    counts[row] = 0;
    totalSeatsInRange[row] = 0;

    for (const seat of seats) {
      if (!seatInRange(seat.number, range)) continue;
      totalSeatsInRange[row] += 1;
      if (seat.status === "Available") counts[row] += 1;
    }
  }

  return { counts, totalSeatsInRange };
}

async function waitForPage(page) {
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
}

async function openAccessibilityDialog(page) {
  if (await page.locator("select#category-select").isVisible().catch(() => false)) return;

  const button = page.getByRole("button", { name: /accessibility|accessible/i }).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click();
  } else {
    const fallback = page.locator("button, [role='button'], a").filter({ hasText: /accessibility|accessible/i }).first();
    if (!(await fallback.isVisible().catch(() => false))) throw new Error("Accessibility button missing");
    await fallback.click();
  }

  await page.waitForSelector("select#category-select", { state: "visible" });
}

async function readSelectOptions(page, selector) {
  const options = await page.locator(`${selector} option`).evaluateAll((items) =>
    items
      .map((option) => ({ label: option.textContent?.trim() ?? "", value: option.value }))
      .filter((option) => option.label && option.value)
  );
  if (options.length === 0) throw new Error(`No options found for ${selector}`);
  return options;
}

async function selectOption(page, selector, labelOrValue) {
  const select = page.locator(selector);
  await select.waitFor({ state: "visible" });
  const options = await readSelectOptions(page, selector);
  const match = options.find((option) => option.label === labelOrValue || option.value === labelOrValue);
  if (!match) throw new Error(`${labelOrValue} missing in ${selector}`);
  await select.selectOption(match.value);
}

function parseRange(value) {
  const match = value.trim().match(/^(\d+)\s*-\s*(\d+)$/);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

function seatInRange(seatNumber, range) {
  const number = Number(seatNumber.trim());
  if (!Number.isFinite(number)) return false;
  return !range || (number >= range.min && number <= range.max);
}
