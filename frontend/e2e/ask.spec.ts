import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");

/** Rows per country in the survey CSV, counted here, independently of the backend. */
function countryCount(country: string): number {
  const [header, ...rows] = readFileSync(SURVEY, "utf8").trim().split(/\r?\n/);
  const index = header.split(",").indexOf("country");
  // comment is the last column and may hold commas; country comes before it.
  return rows.filter((row) => row.split(",")[index] === country).length;
}

async function openAsk(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript((t) => localStorage.setItem("nodux-theme", t), theme);
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Customer survey" }).click();
  await page.getByRole("button", { name: "Explore" }).click();
  const nav = page.getByRole("navigation", { name: "Explorer pages" });
  await nav.getByRole("button", { name: "Ask" }).click();
  await expect(nav.getByRole("button", { name: "Ask" })).toHaveAttribute("aria-current", "page");
}

async function ask(page: Page, question: string) {
  await page.getByLabel("Ask a question about this file").fill(question);
  await page.getByRole("search").getByRole("button", { name: "Ask" }).click();
}

const answerHeading = (page: Page) => page.locator("#ask-answer-title");

test.describe("Ask", () => {
  test("answers an English question and matches an independent count", async ({ page }) => {
    const errors = collectErrors(page);
    await openAsk(page);
    await ask(page, "how many respondents in Colombia");
    await expect(answerHeading(page)).toHaveText("Number of rows where country is Colombia");
    await expect(page.getByTestId("ask-number")).toHaveText(String(countryCount("Colombia")));
    await expect(page.getByText(/Computed by Python on \d+ rows/)).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("answers Spanish and French questions", async ({ page }) => {
    await openAsk(page);
    await ask(page, "promedio de satisfaction por country");
    await expect(answerHeading(page)).toHaveText("Average of satisfaction by country, top 10");
    await ask(page, "moyenne de nps par channel");
    await expect(answerHeading(page)).toHaveText("Average of nps by channel, top 10");
  });

  test("partial question opens the pre-filled builder", async ({ page }) => {
    await openAsk(page);
    await ask(page, "satisfaction by country");
    await expect(page.getByText("I understood part of this question. Complete it below.")).toBeVisible();
    await expect(answerHeading(page)).toHaveCount(0);
    await expect(page.getByTestId("ask-number")).toHaveCount(0);
    const builder = page.getByRole("form", { name: "Query builder" });
    await expect(builder.getByLabel("Group by")).toHaveValue("country");
    await expect(builder.getByLabel("Column", { exact: true })).toHaveValue("satisfaction");
    await expect(builder.getByRole("button", { name: "Run" })).toBeDisabled();
    await builder.getByLabel("Aggregation").selectOption("mean");
    await builder.getByRole("button", { name: "Run" }).click();
    await expect(answerHeading(page)).toHaveText("Average of satisfaction by country, top 10");
  });

  test("Edit re-runs an answer with an 'is one of' filter", async ({ page }) => {
    await openAsk(page);
    await ask(page, "how many respondents in Colombia or Germany");
    const both = String(countryCount("Colombia") + countryCount("Germany"));
    await expect(page.getByTestId("ask-number")).toHaveText(both);
    await page.getByRole("button", { name: "Edit" }).click();
    const builder = page.getByRole("form", { name: "Query builder" });
    await expect(builder.getByLabel("Filter 1 value")).toHaveValue("Colombia, Germany");
    await builder.getByRole("button", { name: "Run" }).click();
    await expect(page.getByText("The question could not be answered")).toHaveCount(0);
    await expect(page.getByTestId("ask-number")).toHaveText(both);
  });

  test("latest question wins", async ({ page }) => {
    let calls = 0;
    await page.route("**/api/v1/datasets/query", async (route) => {
      calls += 1;
      // The first answer arrives late: it must not replace the second one.
      if (calls === 1) await new Promise((done) => setTimeout(done, 1500));
      await route.continue().catch(() => undefined);
    });
    await openAsk(page);
    await ask(page, "how many respondents in Colombia");
    await ask(page, "average nps by country");
    await expect(answerHeading(page)).toHaveText("Average of nps by country, top 10");
    await page.waitForTimeout(2000);
    await expect(answerHeading(page)).toHaveText("Average of nps by country, top 10");
  });

  for (const theme of ["light", "dark"] as const) {
    test(`ask page has no serious accessibility violations in the ${theme} theme`, async ({ page }) => {
      await openAsk(page, theme);
      await ask(page, "average satisfaction by country");
      await expect(answerHeading(page)).toBeVisible();
      await ask(page, "satisfaction by country");
      await expect(page.getByRole("form", { name: "Query builder" })).toBeVisible();
      await expectNoSeriousA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });
  }
});

test.describe("Ask answer across pages and languages", () => {
  test("the answer is still shown after Dashboard and back to Ask", async ({ page }) => {
    await openAsk(page);
    await ask(page, "how many respondents in Colombia");
    await expect(page.getByTestId("ask-number")).toHaveText(String(countryCount("Colombia")));
    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await nav.getByRole("button", { name: "Dashboard" }).click();
    await nav.getByRole("button", { name: "Ask" }).click();
    await expect(answerHeading(page)).toHaveText("Number of rows where country is Colombia");
    await expect(page.getByTestId("ask-number")).toHaveText(String(countryCount("Colombia")));
  });

  test("changing the explorer filters clears the answer", async ({ page }) => {
    await openAsk(page);
    await ask(page, "how many respondents in Colombia");
    await expect(page.getByTestId("ask-number")).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await nav.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("button", { name: "Filter country = Germany" }).click();
    await expect(page.getByText(`${countryCount("Germany")} of 600 rows`, { exact: true })).toBeVisible();
    await nav.getByRole("button", { name: "Ask" }).click();
    await expect(page.getByLabel("Ask a question about this file")).toBeVisible();
    await expect(answerHeading(page)).toHaveCount(0);
  });

  test("Spanish: Ask page, examples and answer title speak Spanish", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
    await page.goto("/upload");
    await page.getByRole("button", { name: "Probar Encuesta de clientes" }).click();
    await page.getByRole("button", { name: "Explorar" }).click();
    const nav = page.getByRole("navigation", { name: "Páginas del explorador" });
    await nav.getByRole("button", { name: "Preguntar" }).click();
    await expect(page.getByRole("button", { name: /^promedio de / })).toBeVisible();
    await page.getByLabel("Haz una pregunta sobre este archivo").fill("cuántas respuestas en Colombia");
    await page.getByRole("search").getByRole("button", { name: "Preguntar" }).click();
    await expect(answerHeading(page)).toHaveText("Número de filas donde country es Colombia");
    await expect(page.getByTestId("ask-number")).toHaveText(String(countryCount("Colombia")));
    await expect(page.getByText(/Calculado por Python sobre \d+ filas/)).toBeVisible();
  });
});
