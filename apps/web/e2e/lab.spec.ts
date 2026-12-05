import { expect, test, type Page } from "@playwright/test";

async function as(page: Page, track: "adults" | "kids") {
  await page.goto("/");
  await page.evaluate((t) => localStorage.setItem("llm-track", t), track);
}

async function noSideScroll(page: Page) {
  const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll).toBeLessThanOrEqual(inner);
}

const num = async (page: Page, id: string) => Number(await page.getByTestId(id).textContent());

test("lab: one word trains to ~0, a few words stop at a floor above 0", async ({ page }, info) => {
  await as(page, "adults");
  await page.goto("/");
  await page.getByRole("link", { name: /Open the lab/ }).click();
  await expect(page).toHaveURL(/\/lab$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Watch a model learn");
  await expect(page.getByTestId("lab-step")).toHaveText("Step 1 of 9");
  await expect(page.getByTestId("lab-means")).toContainText("Finish a run");

  // "cat" = c, a, t plus the word edge: 4 symbols, so a blank model scores ln 4.
  await page.getByRole("button", { name: "Train", exact: true }).click();
  await expect(page.getByTestId("lab-start")).toHaveText("1.39");
  await expect(page.getByTestId("lab-floor")).toHaveText("0.00");
  await expect(page.getByTestId("lab-done")).toHaveText("120", { timeout: 15_000 });
  expect(await num(page, "lab-loss")).toBeLessThan(0.05);
  await expect(page.getByTestId("lab-means")).toContainText("ln 4");
  await expect(page.getByTestId("lab-grid")).toBeVisible();
  await noSideScroll(page);
  await page.screenshot({ path: info.outputPath("step1.png"), fullPage: true });

  await page.getByRole("button", { name: "Next step →" }).click();
  await expect(page.getByTestId("lab-step")).toHaveText("Step 2 of 9");
  await page.getByRole("button", { name: "Train", exact: true }).click();
  await page.getByRole("button", { name: "Jump to the end" }).click();
  await expect(page.getByTestId("lab-done")).toHaveText("120");
  const floor = await num(page, "lab-floor");
  expect(floor).toBeGreaterThan(0.2);
  expect(await num(page, "lab-loss")).toBeGreaterThanOrEqual(floor - 0.01);
});

test("lab: further back lowers the floor, held-back words get their own line, recap renders", async ({ page }) => {
  await as(page, "adults");
  await page.goto("/lab");
  await page.getByRole("button", { name: /Let it look further back/ }).click();
  await page.getByRole("button", { name: "Table: 1 letter back" }).click();
  await page.getByRole("button", { name: "Jump to the end" }).click();
  const tableFloor = await num(page, "lab-floor");
  await page.getByRole("button", { name: "Network: 3 letters back" }).click();
  await page.getByRole("button", { name: "Jump to the end" }).click();
  expect(await num(page, "lab-floor")).toBeLessThan(tableFloor);
  await expect(page.getByTestId("lab-writes").locator("li")).toHaveCount(10);

  await page.getByRole("button", { name: /Check on words it never saw/ }).click();
  await page.getByRole("button", { name: "Big network" }).click();
  await page.getByRole("button", { name: "Jump to the end" }).click();
  await expect(page.getByTestId("lab-best")).toBeVisible();
  await expect(page.getByTestId("lab-means")).toContainText("overfitting");

  await page.getByRole("button", { name: /Read a real chart/ }).click();
  await expect(page.getByTestId("lab-step")).toHaveText("Step 8 of 9");
  await expect(page.getByTestId("lab-read").locator("li")).toHaveCount(5);
  await expect(page.getByTestId("lab-best")).toBeVisible({ timeout: 15_000 });
  await noSideScroll(page);
});

test("lab: the tiny transformer shows its recorded run, trains live and shows a causal attention grid", async ({ page }, info) => {
  await as(page, "adults");
  await page.goto("/lab");
  await page.getByRole("button", { name: /Train a tiny transformer/ }).click();
  await expect(page.getByTestId("lab-step")).toHaveText("Step 9 of 9");
  // The recorded Docker run: checking loss well below the ln(27) = 3.30 start.
  expect(await num(page, "tf-best")).toBeLessThan(2);
  await expect(page.getByTestId("tf-samples").locator("li")).toHaveCount(4);

  await page.getByRole("button", { name: "Train it here" }).click();
  await page.getByRole("button", { name: "Jump to the end" }).click();
  await expect(page.getByTestId("tf-done")).toHaveText("300", { timeout: 30_000 });
  expect(await num(page, "tf-val")).toBeLessThan(2.6);
  await expect(page.getByTestId("tf-writes")).toContainText("the ");
  const attn = page.getByTestId("tf-attn");
  await expect(attn).toBeVisible();
  // 16 letters: the 120 cells above the diagonal are the blocked future.
  await expect(attn.locator("[data-future]")).toHaveCount((16 * 15) / 2);
  await noSideScroll(page);
  await page.screenshot({ path: info.outputPath("transformer.png"), fullPage: true });
});

test("kids: the lab points back to the grown-up track", async ({ page }) => {
  await as(page, "kids");
  await page.goto("/lab");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The lab is for grown-ups");
  await page.getByRole("button", { name: "Switch to the grown-up track" }).click();
  await expect(page.getByTestId("lab-step")).toHaveText("Step 1 of 9");
});

test("every stage links to the next one, and stage 7 leads to the lab", async ({ page }) => {
  await as(page, "adults");
  await page.goto("/learn/1");
  const nav = page.getByRole("navigation", { name: "Stage navigation" });
  for (let n = 2; n <= 7; n++) {
    await nav.getByRole("link", { name: new RegExp(`Stage ${n} →`) }).click();
    await expect(page).toHaveURL(new RegExp(`/learn/${n}$`));
  }
  await nav.getByRole("link", { name: /Training lab/ }).click();
  await expect(page).toHaveURL(/\/lab$/);

  await page.goto("/learn/3");
  await page.getByRole("complementary", { name: "Your model so far" }).getByRole("link", { name: /stage 5/ }).click();
  await expect(page).toHaveURL(/\/learn\/5$/);
});

test("kids: chapters link forward too", async ({ page }) => {
  await as(page, "kids");
  await page.goto("/learn/1");
  await page.getByRole("navigation", { name: "Chapter navigation" }).getByRole("link", { name: /Chapter 2 →/ }).click();
  await expect(page).toHaveURL(/\/learn\/2$/);
});
