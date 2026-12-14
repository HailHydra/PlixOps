import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { Builder, By, until } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";

const BASE_URL = process.env.BASE_URL || "http://localhost:4500";
const STATE_FILE = path.join(process.cwd(), ".data", "unified-state.json");
const TIMEOUT_MS = 35000;

let driver;
let devServer = null;
let stateBackup = null;

async function isServerUp(url) {
  try {
    const res = await fetch(`${url}/login`, { redirect: "manual" });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  }
}

async function waitForServer(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerUp(url)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for Next.js server at ${url}`);
}

async function buildDriver() {
  const options = new chrome.Options();
  options.addArguments(
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--window-size=1440,900"
  );
  return new Builder().forBrowser("chrome").setChromeOptions(options).build();
}

async function signInAs(email) {
  await driver.manage().deleteAllCookies().catch(() => {});
  await driver.get(`${BASE_URL}/login`);
  const emailInput = await driver.wait(until.elementLocated(By.css('input[type="email"]')), TIMEOUT_MS);
  await emailInput.clear();
  await emailInput.sendKeys(email);
  const submitBtn = await driver.findElement(By.css('button.button.primary'));
  await submitBtn.click();
  try {
    await driver.wait(async () => {
      const currentUrl = await driver.getCurrentUrl();
      return !currentUrl.includes("/login");
    }, TIMEOUT_MS);
    await driver.wait(until.elementLocated(By.css(".user-button")), TIMEOUT_MS);
  } catch (err) {
    const url = await driver.getCurrentUrl().catch(() => "unknown");
    const title = await driver.getTitle().catch(() => "unknown");
    throw new Error(`signInAs(${email}) failed at url=${url} title=${title}: ${err.message}`);
  }
}

async function signOut() {
  const closeBtns = await driver.findElements(By.css(".drawer .close-button, .drawer .close-button-rect, .drawer button[aria-label='Close']"));
  if (closeBtns.length > 0) {
    await closeBtns[0].click().catch(() => {});
  } else {
    const backdrops = await driver.findElements(By.css(".drawer-backdrop"));
    if (backdrops.length > 0) {
      await driver.executeScript("arguments[0].click();", backdrops[0]).catch(() => {});
    }
  }
  const userBtn = await driver.wait(until.elementLocated(By.css(".user-button")), TIMEOUT_MS);
  await driver.executeScript("arguments[0].click();", userBtn);
  const signOutBtn = await driver.wait(
    until.elementLocated(By.css(".user-menu button.danger")),
    TIMEOUT_MS
  );
  await signOutBtn.click();
  await driver.wait(until.urlContains("/login"), TIMEOUT_MS);
}

async function clickWhenReady(locator) {
  const el = await driver.wait(until.elementLocated(locator), TIMEOUT_MS);
  await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", el);
  await driver.wait(until.elementIsVisible(el), TIMEOUT_MS);
  await el.click();
  return el;
}

async function openTaskByTitle(title, brandFolder = null) {
  const searchBoxes = await driver.findElements(By.css("#global-search"));
  if (searchBoxes.length > 0) {
    await searchBoxes[0].clear();
    await searchBoxes[0].sendKeys(title);
  }
  if (brandFolder) {
    const folderCard = await driver.wait(
      until.elementLocated(By.xpath(`//button[contains(@class, "folder-card") and contains(., "${brandFolder}")]`)),
      TIMEOUT_MS
    );
    await folderCard.click();
  }
  try {
    const taskCard = await driver.wait(
      until.elementLocated(By.xpath(`//*[contains(text(), "${title}")]`)),
      TIMEOUT_MS
    );
    await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", taskCard);
    await taskCard.click();
    await driver.wait(until.elementLocated(By.css(".drawer, aside.drawer, [role='dialog']")), TIMEOUT_MS);
  } catch (err) {
    const bodyText = await driver.executeScript("return document.body.innerText.slice(0, 800);").catch(() => "");
    throw new Error(`openTaskByTitle("${title}") failed: ${err.message}\nPage text:\n${bodyText}`);
  }
}

describe("Plix Ops Selenium Functional Tests", { timeout: 120000 }, () => {
  const uniqueSuffix = Date.now();
  const testHookTitle = `Selenium E2E Hook ${uniqueSuffix}`;
  const driveCutUrl = "https://drive.google.com/file/d/1SeleniumTestVideoFile/view";
  const driveCutPreviewUrl = "https://drive.google.com/file/d/1SeleniumTestVideoFile/preview";

  before(async () => {
    try {
      stateBackup = await fs.readFile(STATE_FILE, "utf8");
    } catch {
      stateBackup = null;
    }

    if (!(await isServerUp(BASE_URL))) {
      const port = new URL(BASE_URL).port || "4500";
      const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
      devServer = spawn(npmCmd, ["run", "dev", "--", "--port", port], {
        cwd: process.cwd(),
        stdio: "ignore",
        shell: process.platform === "win32",
      });
      await waitForServer(BASE_URL);
    }

    driver = await buildDriver();
  });

  after(async () => {
    if (driver) {
      await driver.quit().catch(() => {});
    }
    if (devServer) {
      devServer.kill("SIGTERM");
    }
    if (stateBackup !== null) {
      await fs.writeFile(STATE_FILE, stateBackup, "utf8").catch(() => {});
    }
  });

  it("1. enforces authentication redirect and role-based UI visibility", async () => {
    await driver.get(`${BASE_URL}/`);
    await driver.wait(until.urlContains("/login"), TIMEOUT_MS);

    await signInAs("isha@plix.com");
    const newBriefButtons = await driver.findElements(By.xpath('//button[contains(., "New brief")]'));
    assert.ok(newBriefButtons.length > 0, "Brand user should see the 'New brief' button");

    await signOut();

    await signInAs("himani@plix.com");
    const contentNewBrief = await driver.findElements(By.xpath('//button[contains(., "New brief")]'));
    assert.equal(contentNewBrief.length, 0, "Content user should not see the 'New brief' button");

    await signOut();
  });

  it("2. completes Brief -> Script -> Video Drive Link -> Brand Approval workflow", async () => {
    // Step A: Brand creates a new brief
    await signInAs("isha@plix.com");
    const newBriefBtn = await driver.wait(
      until.elementLocated(By.xpath('//button[contains(., "New brief")]')),
      TIMEOUT_MS
    );
    await newBriefBtn.click();

    const modal = await driver.wait(until.elementLocated(By.css(".new-brief-modal")), TIMEOUT_MS);
    const hookInput = await modal.findElement(By.css('input[placeholder*="3 Seconds to Clear Skin"]'));
    await hookInput.sendKeys(testHookTitle);

    // Select a product from ProductCombobox
    const productInput = await modal.findElement(By.css(".product-combobox-input-box input"));
    await productInput.click();
    const firstProductOption = await driver.wait(
      until.elementLocated(By.css(".product-combobox-item")),
      TIMEOUT_MS
    );
    await firstProductOption.click();

    // Ensure category is "Skin" so CATEGORY_ROUTING assigns Himani (himani@plix.com)
    const categorySelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Category")]]//select')
    );
    await categorySelect.findElement(By.css('option[value="Skin"]')).click();

    const sendToContentBtn = await modal.findElement(By.xpath('.//button[contains(., "Send to Content Team")]'));
    await sendToContentBtn.click();
    await driver.wait(until.stalenessOf(modal), TIMEOUT_MS);
    await signOut();

    // Step B: Content submits script
    await signInAs("himani@plix.com");
    await openTaskByTitle(testHookTitle);

    const scriptHookInput = await driver.wait(
      until.elementLocated(By.css('input[placeholder="Enter the hook name"]')),
      TIMEOUT_MS
    );
    await scriptHookInput.clear();
    await scriptHookInput.sendKeys(testHookTitle);

    const scriptUrlInput = await driver.findElement(By.css('input[placeholder*="docs.google.com/document"]'));
    await scriptUrlInput.sendKeys("https://docs.google.com/document/d/1SeleniumTestScriptDoc/edit");

    const submitScriptBtn = await driver.findElement(By.xpath('//button[contains(., "Send script to Brand Team")]'));
    await submitScriptBtn.click();
    await driver.wait(until.stalenessOf(submitScriptBtn), TIMEOUT_MS);
    await signOut();

    // Step C: Brand approves script
    await signInAs("isha@plix.com");
    await openTaskByTitle(testHookTitle, "Script Approval");
    const approveScriptBtn = await clickWhenReady(By.xpath('//button[contains(., "Approve Script")]'));
    await driver.wait(until.stalenessOf(approveScriptBtn), TIMEOUT_MS);
    await signOut();

    // Step D: Video Team submits a Google Drive video cut link
    await signInAs("noah@plix.com");
    await openTaskByTitle(testHookTitle);
    const videoUrlInput = await driver.wait(
      until.elementLocated(By.css('input[placeholder*="drive.google.com/file/d"]')),
      TIMEOUT_MS
    );
    await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", videoUrlInput);
    await videoUrlInput.sendKeys(driveCutUrl);

    const submitVideoBtn = await clickWhenReady(
      By.xpath('//form//button[@type="submit" and (contains(., "Submit") or contains(., "Send"))]')
    );
    await driver.wait(until.stalenessOf(submitVideoBtn), TIMEOUT_MS);
    await signOut();

    // Step E: Brand verifies embedded Drive preview iframe and approves video
    await signInAs("isha@plix.com");
    await openTaskByTitle(testHookTitle, "Video Review");

    const previewIframe = await driver.wait(
      until.elementLocated(By.css(`iframe[src="${driveCutPreviewUrl}"]`)),
      TIMEOUT_MS
    );
    assert.ok(previewIframe, "Brand review drawer should embed the Google Drive /preview iframe");

    const approveVideoBtn = await clickWhenReady(By.xpath('//button[contains(., "Approve Video")]'));
    await driver.wait(until.stalenessOf(approveVideoBtn), TIMEOUT_MS);
    await signOut();
  });

  it("3. validates Final / Master Drive link submission and surfaces server errors", async () => {
    await signInAs("noah@plix.com");
    await openTaskByTitle(testHookTitle);

    const finalInput = await driver.wait(
      until.elementLocated(By.css('input[placeholder="https://drive.google.com/drive/folders/..."]')),
      TIMEOUT_MS
    );
    const sendFinalBtn = await driver.findElement(By.xpath('//button[contains(., "Send to Performance Team")]'));

    // Rejects single file links with 400 validation message
    await finalInput.sendKeys("https://drive.google.com/file/d/1SeleniumFinalMasterFile/view");
    await sendFinalBtn.click();

    const fileAlert = await driver.wait(until.elementLocated(By.css('[role="alert"]')), TIMEOUT_MS);
    const fileErrorText = await fileAlert.getText();
    assert.match(fileErrorText, /folder link/i);

    // Valid Drive folder link: succeeds if Drive is configured, or surfaces 502 alert otherwise
    await finalInput.clear();
    await finalInput.sendKeys("https://drive.google.com/drive/folders/1SeleniumFinalMasterFolder");
    await sendFinalBtn.click();

    await driver.wait(async () => {
      const alerts = await driver.findElements(By.css('[role="alert"]'));
      const toasts = await driver.findElements(By.xpath('//*[contains(text(), "High-quality video delivered to Performance Team!")]'));
      return (alerts.length > 0 && !(await alerts[0].getText()).match(/single file link/i)) || toasts.length > 0;
    }, TIMEOUT_MS);

    await signOut();
  });
});
