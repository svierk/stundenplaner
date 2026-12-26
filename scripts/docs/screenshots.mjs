/**
 * Creates the images of the documentation and the file with the example school.
 * Run `npm run docs:screenshots` after changes to the interface; it needs Google Chrome.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { connectApp, createSchool, startServer } from "./browser-app.mjs";
import { exampleSchool } from "./example-school.mjs";

const output = fileURLToPath(new URL("../../docs/public/", import.meta.url));
const WINDOW = { width: 1280, height: 800 }; // as the window of the app
const TALL = { width: 1280, height: 1900 }; // shows forms without scrolling

const { server, url } = await startServer();
const browser = await chromium.launch({ channel: "chrome" });
const converter = await browser.newPage();

/** Playwright only creates PNG and JPEG files, WebP is much smaller. */
async function saveImage(name, png) {
  const base64 = await converter.evaluate(async (source) => {
    const image = new Image();
    image.src = `data:image/png;base64,${source}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff"; // for the PDF, whose background is transparent
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.9).split(",")[1];
  }, png.toString("base64"));
  writeFileSync(`${output}images/${name}.webp`, Buffer.from(base64, "base64"));
}

/** Opens the app with the example school, optionally after changing it. */
async function openApp(change = (school) => school) {
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
    locale: "de-DE",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.clock.setFixedTime(new Date("2026-08-03T09:00:00"));
  const app = await connectApp(page);
  await page.goto(url);
  // A plain background behind dialogs, and no messages in the images
  const css = `.backdrop-blur-sm { background: #fff !important; backdrop-filter: none !important; }
    [role=status], [data-radix-toast-announce], ol[tabindex="-1"] { visibility: hidden; }`;
  const open = async (path) => {
    await page.goto(url + path);
    await page.addStyleTag({ content: css });
    await page.waitForLoadState("networkidle");
  };
  await createSchool(page, change(structuredClone(exampleSchool)));
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const generate = async () => {
    await open("timetable");
    await click("Stundenplan generieren");
    await page.getByText(/^Klasse 1a$/).waitFor({ timeout: 120_000 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
  };
  const shoot = async (name, target = page) => saveImage(name, await target.screenshot());
  /** A form in full length. Its lists start with what is chosen, and no field has the focus. */
  const shootForm = async (name, path, button) => {
    await page.setViewportSize(TALL);
    await open(path);
    await click(button);
    await page.getByRole("dialog").evaluate((dialog) => {
      document.activeElement.blur();
      for (const list of dialog.querySelectorAll(".overflow-y-auto")) {
        const chosen = list.querySelector("[data-state=checked]");
        if (chosen) list.scrollTop = chosen.offsetTop - list.offsetTop - 12;
      }
    });
    await page.waitForTimeout(300);
    await shoot(name, page.getByRole("dialog"));
    await page.setViewportSize(WINDOW);
  };
  return { ...app, page, open, click, generate, shoot, shootForm };
}

async function shootConfiguration() {
  const { page, open, click, shoot, shootForm } = await openApp();
  for (const name of ["subjects", "teachers", "classes"]) {
    await open(name);
    await shoot(name);
  }
  await open("settings");
  await page.getByText("Unterrichtsstunden pro Klassenstufe").waitFor();
  await shoot("settings");
  await shootForm("subject-form", "subjects", "Sport bearbeiten");
  await shootForm("subject-form-partners", "subjects", "Philosophie bearbeiten");
  await shootForm("teacher-form", "teachers", "HOF bearbeiten");
  await shootForm("trainee-form", "teachers", "SOM bearbeiten");
  await shootForm("class-form", "classes", "1a bearbeiten");

  await open("subjects");
  await click("Sport bearbeiten");
  await click("Hilfe zu: Nicht mehrfach am gleichen Tag");
  await page.waitForTimeout(300);
  await shoot("help", page.getByRole("dialog").first());
}

async function shootTimetable() {
  const { page, savedFiles, click, generate, shoot } = await openApp();
  await generate();
  await shoot("timetable");

  // Hold a lesson: the lessons it can swap places with are highlighted
  const table = page.locator("table").first();
  const lesson = table.locator("td[data-day='1'][data-slot='1'] > div");
  const box = await lesson.boundingBox();
  await page.mouse.move(box.x + 60, box.y + 25);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 60, { steps: 5 });
  await page.waitForTimeout(300);
  await shoot("timetable-swap");
  await page.mouse.move(box.x + 60, box.y + 25);
  await page.mouse.up();

  await click("Stundenpläne verwalten");
  await page.waitForTimeout(300);
  await shoot("timetable-manage", page.getByRole("dialog"));
  await page.getByRole("button", { name: /als Datei weitergeben/ }).click();
  await page.waitForTimeout(500);
  const [shared] = [...savedFiles].find(([name]) => name.endsWith(".stundenplan"));
  const file = JSON.parse(savedFiles.get(shared).toString());
  writeFileSync(
    `${output}downloads/example-school.stundenplan`,
    `${JSON.stringify({ ...file, name: "Beispielschule 2026/2027" }, null, 2)}\n`,
  );
  await page.getByRole("button", { name: "Schließen" }).first().click();

  await page.getByTitle("Klasse 3a als PDF-Datei exportieren").click();
  await page.waitForTimeout(2000);
  const [, pdf] = [...savedFiles].find(([name]) => name.endsWith(".pdf"));
  if (process.platform === "darwin") await shootPdf(pdf);

  await click("Lehrkräfte");
  await page.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "Sommer, Nele" }).click();
  await page.waitForTimeout(300);
  await shoot("timetable-teacher");
}

/**
 * Only macOS can turn a PDF into an image without further programs. Quick Look draws it in the
 * requested size, whereas `sips` would enlarge a small image and make the text blurry.
 */
async function shootPdf(pdf) {
  const folder = mkdtempSync(join(tmpdir(), "stundenplaner-"));
  writeFileSync(join(folder, "plan.pdf"), pdf);
  const size = ["-s", "2560"];
  execFileSync("qlmanage", ["-t", ...size, "-o", folder, join(folder, "plan.pdf")]);
  await saveImage("export-pdf", readFileSync(join(folder, "plan.pdf.png")));
}

/** Without English, class 3a has fewer lessons than its grade needs per day. */
async function shootWarnings() {
  const { page, generate, shoot } = await openApp((school) => {
    school.subjects.find((s) => s.name === "Englisch").excluded = ["3a"];
    return school;
  });
  await generate();
  await page.getByRole("button", { name: /Warnung/ }).click();
  await page.waitForTimeout(300);
  await shoot("timetable-warnings");
}

try {
  await Promise.all([shootConfiguration(), shootTimetable(), shootWarnings()]);
} finally {
  await browser.close();
  await server.close();
}
