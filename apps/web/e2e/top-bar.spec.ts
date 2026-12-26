import { expect, test, type Page } from "@playwright/test";

// Set the track before any page script runs. Opening "/" first races the dev
// server: its first on-demand compile makes the dev client reload "/", which
// interrupts the next navigation (seen on WebKit).
async function fresh(page: Page, track: "adults" | "kids") {
  await page.addInitScript((t) => localStorage.setItem("llm-track", t), track);
}

/** The bar's top edge sits at the top of the screen and it is fully on screen. */
async function pinned(page: Page) {
  const bar = page.getByTestId("top-bar");
  await expect(bar).toBeInViewport({ ratio: 1 });
  const box = (await bar.boundingBox())!;
  expect(Math.abs(box.y)).toBeLessThan(1);
}

for (const track of ["adults", "kids"] as const) {
  test(`${track}: the top bar stays pinned after scrolling to the bottom, and its links work`, async ({ page }) => {
    await fresh(page, track);
    await page.goto("/learn/5");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Nothing starts hidden under the bar.
    const bar = (await page.getByTestId("top-bar").boundingBox())!;
    const h1 = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    expect(h1.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    await pinned(page);

    await page.getByTestId("top-bar").getByRole("link", { name: track === "kids" ? "My words" : "Word book" }).click();
    // The dev server compiles /words on first visit before the URL changes.
    await expect(page).toHaveURL(/\/words$/, { timeout: 20_000 });
    await pinned(page);
  });
}

// On a 390-wide phone the bar used to squeeze its buttons until their labels
// wrapped ("Give it a brain" over three lines) and the bar spilled sideways.
// Now each control keeps one line and the nav wraps to its own row instead.
for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`top bar at ${size.width}x${size.height}: one-line controls, nothing spills sideways`, async ({ page }) => {
    await page.setViewportSize(size);
    await fresh(page, "adults");
    await page.goto("/");
    const bar = page.getByTestId("top-bar");
    await expect(bar).toBeVisible();

    const wide = await bar.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, page: document.documentElement.scrollWidth }));
    expect(wide.scroll).toBeLessThanOrEqual(wide.client);
    expect(wide.page).toBeLessThanOrEqual(size.width);

    const controls = bar.locator("nav a, nav button");
    const n = await controls.count();
    expect(n).toBeGreaterThan(2);
    for (let i = 0; i < n; i++) {
      const c = controls.nth(i);
      if (!(await c.isVisible())) continue;
      const box = (await c.boundingBox())!;
      // One line of 12–15px text plus padding is under 36px; two lines is not.
      expect(box.height, `${await c.innerText()} wraps`).toBeLessThan(36);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
    }
    await page.screenshot({ path: `${process.env.SHOTS ?? "test-results"}/top-bar-${size.width}x${size.height}.png` });
  });
}
