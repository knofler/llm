import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { TYPE_STAGES, type Step } from "../src/content/type";

// Walks the whole type-it-yourself track with the "show me" spellings, in real
// Python in the browser. Needs the network (Python from its CDN, Wikipedia).
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const unscramble = (s: string) => [...Buffer.from(s, "base64").toString("utf8")].reverse().join("");
const box = (page: Page) => page.getByTestId("line-box");
const result = (page: Page) => page.getByTestId("result");
const run = (page: Page) => page.getByRole("button", { name: "Run", exact: true });

async function type(page: Page, code: string) {
  await expect(box(page)).toBeEnabled();
  await box(page).fill(code);
  await expect(run(page)).toBeEnabled({ timeout: 60_000 });
  await run(page).click();
}

async function predict(page: Page, step: Step) {
  await page.getByRole("button", { name: step.predict.options[step.predict.right], exact: true }).click();
}

async function pass(page: Page, step: Step, shot?: string, predicted = false) {
  await expect(page.getByRole("heading", { name: step.title })).toBeVisible();
  if (!predicted) await predict(page, step);
  await type(page, unscramble(step.shown));
  await expect(result(page)).toHaveAttribute("data-status", "passed", { timeout: 90_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (shot) await page.screenshot({ path: shot, fullPage: true });
  await page.getByRole("button", { name: "Next" }).click();
}

// Lines the tab would forgive but plain Python would not: [replace, with, status, message].
const SLIPS: Record<string, [string, string, string, string][]> = {
  page: [[", headers=me", "", "error", "who is asking"]],
  get: [
    [", headers=me", "", "wrong", "HTTP Error 403"],
    ["quote(title)", "title", "wrong", "space"],
    ["quote(title)", "quote(title.lower())", "wrong", "no saved copy"],
    ['api + "&titles="', '"https://en.wikipedia.org/w/api.php?titles="', "wrong", "does not begin with api"],
  ],
};

async function refused(page: Page, step: Step) {
  await expect(page.getByRole("heading", { name: step.title })).toBeVisible();
  await predict(page, step);
  const line = unscramble(step.shown);
  for (const [from, to, status, says] of SLIPS[step.id]) {
    expect(line).toContain(from);
    await type(page, line.replace(from, to));
    await expect(result(page)).toContainText(says, { timeout: 90_000 });
    await expect(result(page)).toHaveAttribute("data-status", status);
    await guess(page);
  }
}

const guess = async (page: Page) => {
  await page.getByLabel("What do you think is wrong?").fill("a slip");
  await page.getByRole("button", { name: "That is my guess" }).click();
};

test("the three stages, wrong lines, from blank and the program", async ({ page }, info) => {
  const shot = (name: string) => info.outputPath(`${name}.png`);
  await page.goto("/type");
  await page.screenshot({ path: shot("overview"), fullPage: true });

  await page.goto("/type/1");
  await expect(page.getByText("This stage builds on the lines before it.")).toBeVisible();

  await page.goto("/type/0");
  const [first, second] = TYPE_STAGES[0].steps;
  await expect(box(page)).toBeDisabled();
  await predict(page, first);

  // Python error: its message plus a plain sentence, and no hint before a guess.
  await type(page, "2 +");
  await expect(result(page)).toHaveAttribute("data-status", "error", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Hint" })).toBeDisabled();
  await guess(page);
  // Runs but wrong.
  await type(page, "2 + 2");
  await expect(result(page)).toHaveAttribute("data-status", "wrong");
  await guess(page);
  await page.screenshot({ path: shot("wrong-line"), fullPage: true });
  await page.getByRole("button", { name: "Hint" }).click();
  await page.getByRole("button", { name: "Another hint" }).click();
  await page.getByRole("button", { name: "Another hint" }).click();
  await page.getByRole("button", { name: "Show me" }).click();
  await expect(page.getByTestId("shown-line")).toHaveText(unscramble(first.shown));
  await expect(box(page)).not.toHaveValue(unscramble(first.shown));
  await type(page, "3+2");
  await expect(result(page)).toHaveAttribute("data-status", "passed");
  await page.getByRole("button", { name: "Next" }).click();

  // A wrong line leaves memory as it was.
  await predict(page, second);
  await type(page, 'text = "apple"');
  await expect(result(page)).toHaveAttribute("data-status", "wrong");
  await expect(page.getByTestId("memory")).toContainText("empty");

  await page.reload();
  for (const step of TYPE_STAGES[0].steps.slice(1)) await pass(page, step);
  await expect(page.getByTestId("stage-done")).toBeVisible();

  for (const stage of TYPE_STAGES.slice(1)) {
    await page.goto(`/type/${stage.n}`);
    // The line shown in stage 0 is owed: recall it once before going on.
    if (stage.n === 1) {
      await page.getByRole("button", { name: "Type them now" }).click();
      await type(page, unscramble(first.shown));
      await page.getByRole("button", { name: "Next" }).click();
    }
    for (const step of stage.steps) {
      if (step.id in SLIPS) await refused(page, step);
      await pass(page, step, step.id === "loop" || step.id === "stoi" ? shot(step.id) : undefined, step.id in SLIPS);
    }
    await expect(page.getByTestId("stage-done")).toBeVisible();
  }
  await page.screenshot({ path: shot("stage-2-done"), fullPage: true });

  // From blank: stage 2 again, task sentences only.
  await page.getByRole("button", { name: "Wipe it and type it from blank" }).click();
  for (const step of TYPE_STAGES[2].steps.filter((s) => s.kind !== "break")) {
    await expect(page.getByRole("heading", { name: step.title })).toBeVisible();
    await expect(page.getByText(step.idea)).toHaveCount(0);
    await type(page, unscramble(step.shown));
    await page.getByRole("button", { name: "Next" }).click();
  }
  await expect(page.getByRole("button", { name: "From blank again" })).toBeVisible();

  await page.getByText("My program").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download mymodel.py" }).click();
  const file = info.outputPath("mymodel.py");
  await (await download).saveAs(file);
  const text = readFileSync(file, "utf8");
  expect(text).toContain("stoi = ");
  expect(text).not.toMatch(/\bawait\b|pyfetch/);
});

test("stop ends a line that never finishes, and paste is off", async ({ page }) => {
  await page.goto("/type/0");
  await predict(page, TYPE_STAGES[0].steps[0]);
  await type(page, "while True: pass");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(box(page)).toHaveValue("while True: pass");
  await type(page, "2 + 3");
  await expect(result(page)).toHaveAttribute("data-status", "passed", { timeout: 60_000 });
  const blocked = await box(page).evaluate((el) => {
    const e = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(blocked).toBe(true);
});

test("the home page links the track, and the credits name every article", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Write the model yourself/ }).click();
  await page.getByRole("link", { name: "Credits and licence" }).click();
  await expect(page.getByRole("link", { name: "Claude Shannon" })).toHaveAttribute("href", /oldid=\d+/);
  await expect(page.getByRole("link", { name: /ShareAlike 4\.0/ })).toBeVisible();
});
