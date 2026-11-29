/**
 * Visual smoke test: drives the real UI with a headless browser and saves screenshots.
 *   npx tsx scripts/screenshots.ts [outDir]     (dev server must be running)
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.argv[2] ?? path.join(process.cwd(), ".data", "shots");

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()} @ ${page.url()}`));

  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, "1-dashboard.png"), fullPage: true });

  await page.goto(`${BASE}/process`, { waitUntil: "load" });
  await page.screenshot({ path: path.join(OUT, "2-process.png"), fullPage: true });

  // Process the scanned / no-PO demo invoice through the UI, capture it mid-run and finished.
  const card = page.locator("div.rounded-xl", { hasText: "Kaveri Facility Services" }).first();
  await card.getByRole("button", { name: /Process/ }).click();
  await page.waitForURL(/\/runs\//, { timeout: 20000 });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: path.join(OUT, "3-run-live.png") });
  await page.getByText(/Needs review|Approved for payment|Rejected/).first().waitFor({ timeout: 90000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, "4-run-done.png"), fullPage: true });

  await page.goto(`${BASE}/records`, { waitUntil: "load" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, "5-records.png"), fullPage: true });

  await page.goto(`${BASE}/how-it-works`, { waitUntil: "load" });
  await page.screenshot({ path: path.join(OUT, "6-how.png"), fullPage: true });

  await page.goto(`${BASE}/review`, { waitUntil: "load" });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, "7-review.png"), fullPage: true });
  const runUrl = page.url();

  // Phone-sized pass: dashboard and a run page
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  phone.on("pageerror", (e) => errors.push(`phone pageerror: ${e.message}`));
  await phone.goto(`${BASE}/`, { waitUntil: "load" });
  await phone.waitForTimeout(2000);
  await phone.screenshot({ path: path.join(OUT, "8-phone-dashboard.png"), fullPage: true });
  await phone.goto(`${BASE}/process`, { waitUntil: "load" });
  await phone.waitForTimeout(800);
  await phone.screenshot({ path: path.join(OUT, "9-phone-process.png") });
  void runUrl;

  await browser.close();
  console.log(errors.length ? errors.join("\n") : "no browser errors");
  console.log(`screenshots in ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
