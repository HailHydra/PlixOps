import { after, afterEach, before, beforeEach, describe, it } from "node:test";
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
  const submitBtn = await driver.findElement(By.css("button.button.primary"));
  await submitBtn.click();
  await driver.wait(async () => {
    const currentUrl = await driver.getCurrentUrl();
    return !currentUrl.includes("/login");
  }, TIMEOUT_MS);
  await driver.wait(until.elementLocated(By.css(".user-button")), TIMEOUT_MS);
}

async function signOut() {
  const closeBtns = await driver.findElements(
    By.css(".drawer .close-button, .drawer .close-button-rect, .drawer button[aria-label='Close']")
  );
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
  const signOutBtn = await driver.wait(until.elementLocated(By.css(".user-menu button.danger")), TIMEOUT_MS);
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
  const taskCard = await driver.wait(
    until.elementLocated(By.xpath(`//*[contains(text(), "${title}")]`)),
    TIMEOUT_MS
  );
  await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", taskCard);
  await taskCard.click();
  await driver.wait(until.elementLocated(By.css(".drawer, aside.drawer, [role='dialog']")), TIMEOUT_MS);
}

async function getDrawerText() {
  const drawer = await driver.wait(until.elementLocated(By.css("aside.drawer, .drawer")), TIMEOUT_MS);
  await driver.wait(until.elementIsVisible(drawer), TIMEOUT_MS);
  let text = "";
  await driver.wait(async () => {
    text = await driver.executeScript("return arguments[0].textContent || '';", drawer);
    return text.trim().length > 0;
  }, TIMEOUT_MS);
  return text;
}

describe("Video Dashboard & Cross-Team Payload Transfer", { timeout: 180000 }, () => {
  const runId = Date.now();
  const standardTitle = `CrossTeam Hook ${runId}`;
  const directTitle = `DirectVideo Hook ${runId}`;
  const brandReferenceUrl = "https://www.instagram.com/reel/example-ref";
  const brandComments = `Brand payload guidelines ${runId}`;
  const scriptDocUrl = `https://docs.google.com/document/d/1CrossTeamScript${runId}/edit`;
  const reworkReason = `Need tighter 3-second hook ${runId}`;
  const driveVideoId = `1CrossTeamVideo${runId}`;
  const driveVideoUrl = `https://drive.google.com/file/d/${driveVideoId}/view`;
  const drivePreviewUrl = `https://drive.google.com/file/d/${driveVideoId}/preview`;
  const editorNotes = `9:16 1080x1920 cut ${runId}`;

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
  });

  beforeEach(async () => {
    driver = await buildDriver();
  });

  afterEach(async () => {
    if (driver) {
      await driver.quit().catch(() => {});
      driver = null;
    }
  });

  after(async () => {
    if (devServer) devServer.kill("SIGTERM");
    if (stateBackup !== null) {
      await fs.writeFile(STATE_FILE, stateBackup, "utf8").catch(() => {});
    }
  });

  it("1. verifies Video Dashboard UI, queue filters, List/Board toggle, and Submit Video modal", async () => {
    await signInAs("noah@plix.com");

    // Verify Video Team desk header and queue sections
    const pageText = await driver.executeScript("return document.body.innerText;");
    assert.match(pageText, /Video Production/);
    assert.match(pageText, /Video queue/);
    assert.match(pageText, /Video changes/);
    assert.match(pageText, /Video approval/);

    // Verify category filter dropdown (<select aria-label="Filter cards by category">) and its options
    const categoryFilter = await driver.wait(
      until.elementLocated(By.css('select[aria-label="Filter cards by category"]')),
      TIMEOUT_MS
    );
    for (const cat of ["Skin", "Hair", "Nutra", "Global"]) {
      const catOpt = await categoryFilter.findElements(By.css(`option[value="${cat}"]`));
      assert.ok(catOpt.length > 0, `Category filter '${cat}' should be rendered on Video dashboard`);
    }

    // Toggle List -> Board -> List
    const listBtn = await clickWhenReady(By.xpath('//button[normalize-space(.)="List"]'));
    assert.ok(listBtn);
    const boardBtn = await clickWhenReady(By.xpath('//button[normalize-space(.)="Board"]'));
    assert.ok(boardBtn);

    // Open and inspect the topbar Submit Video modal
    await clickWhenReady(By.xpath('//button[contains(., "Submit Video")]'));
    const modal = await driver.wait(
      until.elementLocated(By.xpath('//div[contains(@class, "modal") and .//h2[contains(., "Submit Video Cut")]]')),
      TIMEOUT_MS
    );
    const modalText = await modal.getText();
    assert.match(modalText, /VIDEO TEAM SUBMISSION/i);
    assert.match(modalText, /Select Video Task/i);

    // Close modal via Cancel
    await modal.findElement(By.xpath('.//button[normalize-space(.)="Cancel"]')).click();
    await driver.wait(until.stalenessOf(modal), TIMEOUT_MS);
    await signOut();
  });

  it("2. preserves payload across Brand -> Content -> Brand -> Video -> Content rework -> Video -> Brand", async () => {
    // 1. Brand creates brief with rich payload
    await signInAs("isha@plix.com");
    await clickWhenReady(By.xpath('//button[contains(., "New brief")]'));

    const modal = await driver.wait(until.elementLocated(By.css(".new-brief-modal")), TIMEOUT_MS);
    await modal.findElement(By.css('input[placeholder*="3 Seconds to Clear Skin"]')).sendKeys(standardTitle);

    await modal.findElement(By.css(".product-combobox-input-box input")).click();
    const firstProduct = await driver.wait(until.elementLocated(By.css(".product-combobox-item")), TIMEOUT_MS);
    await firstProduct.click();

    const categorySelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Category")]]//select')
    );
    await categorySelect.findElement(By.css('option[value="Skin"]')).click();

    const prioritySelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Priority")]]//select')
    );
    await prioritySelect.findElement(By.css('option[value="P0"]')).click();

    await modal.findElement(By.css('input[placeholder*="Instagram link"]')).sendKeys(brandReferenceUrl);
    await modal.findElement(By.css('textarea[placeholder*="comments"]')).sendKeys(brandComments);

    await modal.findElement(By.xpath('.//button[contains(., "Send to Content Team")]')).click();
    await driver.wait(until.stalenessOf(modal), TIMEOUT_MS);
    await signOut();

    // 2. Content verifies Brand payload & submits script payload
    await signInAs("himani@plix.com");
    await openTaskByTitle(standardTitle);
    const contentDrawerText = await getDrawerText();
    assert.match(contentDrawerText, new RegExp(brandComments));
    assert.match(contentDrawerText, /P0/);
    assert.match(contentDrawerText, /Skin/);

    const hookField = await driver.wait(
      until.elementLocated(By.css('input[placeholder="Enter the hook name"]')),
      TIMEOUT_MS
    );
    await hookField.clear();
    await hookField.sendKeys(standardTitle);
    await driver.findElement(By.css('input[placeholder*="docs.google.com/document"]')).sendKeys(scriptDocUrl);

    const submitScriptBtn = await clickWhenReady(By.xpath('//button[contains(., "Send script to Brand Team")]'));
    await driver.wait(until.stalenessOf(submitScriptBtn), TIMEOUT_MS);
    await signOut();

    // 3. Brand verifies script link & approves
    await signInAs("isha@plix.com");
    await openTaskByTitle(standardTitle, "Script Approval");
    const scriptLinkEl = await driver.wait(
      until.elementLocated(By.css(`.drawer a[href="${scriptDocUrl}"]`)),
      TIMEOUT_MS
    );
    assert.ok(scriptLinkEl, "Brand Script Approval drawer must receive Content's scriptLink");

    const approveScriptBtn = await clickWhenReady(By.xpath('//button[contains(., "Approve Script")]'));
    await driver.wait(until.stalenessOf(approveScriptBtn), TIMEOUT_MS);
    await signOut();

    // 4. Video verifies approved scriptLink transferred, then sends rework back to Content
    await signInAs("noah@plix.com");
    await openTaskByTitle(standardTitle);
    const videoScriptLink = await driver.wait(
      until.elementLocated(By.css(`.drawer a[href="${scriptDocUrl}"]`)),
      TIMEOUT_MS
    );
    assert.ok(videoScriptLink, "Video drawer must receive approved scriptLink");

    await clickWhenReady(By.xpath('//div[contains(@class, "drawer")]//button[contains(., "Request changes")]'));
    const reworkInput = await driver.wait(
      until.elementLocated(By.css('input[placeholder*="revised in the script"]')),
      TIMEOUT_MS
    );
    await reworkInput.sendKeys(reworkReason);
    const sendBackBtn = await clickWhenReady(By.xpath('//button[contains(., "Send back to Content")]'));
    await driver.wait(until.stalenessOf(sendBackBtn), TIMEOUT_MS);
    await signOut();

    // 5. Content verifies Video rework comment arrived & resubmits script
    await signInAs("himani@plix.com");
    await openTaskByTitle(standardTitle);
    const reworkDrawerText = await getDrawerText();
    assert.match(reworkDrawerText, new RegExp(reworkReason));

    await driver.findElement(By.css('input[placeholder*="docs.google.com/document"]')).sendKeys(scriptDocUrl);
    const resubmitScriptBtn = await clickWhenReady(By.xpath('//button[contains(., "Send script to Brand Team")]'));
    await driver.wait(until.stalenessOf(resubmitScriptBtn), TIMEOUT_MS);
    await signOut();

    // 6. Brand approves revised script
    await signInAs("isha@plix.com");
    await openTaskByTitle(standardTitle, "Script Approval");
    const approveRevisedBtn = await clickWhenReady(By.xpath('//button[contains(., "Approve Script")]'));
    await driver.wait(until.stalenessOf(approveRevisedBtn), TIMEOUT_MS);
    await signOut();

    // 7. Video submits Drive video cut + editor notes
    await signInAs("noah@plix.com");
    await openTaskByTitle(standardTitle);
    const videoUrlInput = await driver.wait(
      until.elementLocated(By.css('input[placeholder*="drive.google.com/file/d"]')),
      TIMEOUT_MS
    );
    await videoUrlInput.sendKeys(driveVideoUrl);
    await driver
      .findElement(By.css('input[placeholder*="Aspect ratio, duration"]'))
      .sendKeys(editorNotes);

    const submitCutBtn = await clickWhenReady(By.xpath('//button[contains(., "Send cut to Brand for approval")]'));
    await driver.wait(until.stalenessOf(submitCutBtn), TIMEOUT_MS);
    await signOut();

    // 8. Brand verifies Drive preview iframe, editor notes, and approves video
    await signInAs("isha@plix.com");
    await openTaskByTitle(standardTitle, "Video Review");
    const brandVideoText = await getDrawerText();
    assert.match(brandVideoText, new RegExp(editorNotes));

    const previewIframe = await driver.wait(
      until.elementLocated(By.css(`iframe[src="${drivePreviewUrl}"]`)),
      TIMEOUT_MS
    );
    assert.ok(previewIframe, "Brand Video Review drawer must embed the Drive /preview iframe");

    const approveVideoBtn = await clickWhenReady(By.xpath('//button[contains(., "Approve Video")]'));
    await driver.wait(until.stalenessOf(approveVideoBtn), TIMEOUT_MS);
    await signOut();
  });

  it("3. routes direct-to-video formats (Pack Extension) straight from Brand to Video queue with payload intact", async () => {
    await signInAs("isha@plix.com");
    await clickWhenReady(By.xpath('//button[contains(., "New brief")]'));

    const modal = await driver.wait(until.elementLocated(By.css(".new-brief-modal")), TIMEOUT_MS);
    await modal.findElement(By.css('input[placeholder*="3 Seconds to Clear Skin"]')).sendKeys(directTitle);

    await modal.findElement(By.css(".product-combobox-input-box input")).click();
    const firstProduct = await driver.wait(until.elementLocated(By.css(".product-combobox-item")), TIMEOUT_MS);
    await firstProduct.click();

    const briefTypeSelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Brief Type")]]//select')
    );
    await briefTypeSelect.findElement(By.css('option[value="b2g2"]')).click();

    const formatSelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Content Format")]]//select')
    );
    await formatSelect.findElement(By.css('option[value="Pack Extension"]')).click();

    const directSubmitBtn = await modal.findElement(By.xpath('.//button[contains(., "Send to Video Team")]'));
    await directSubmitBtn.click();
    await driver.wait(until.stalenessOf(modal), TIMEOUT_MS);
    await signOut();

    // Video Team immediately sees the direct-to-video task in Video queue
    await signInAs("noah@plix.com");
    await openTaskByTitle(directTitle);
    const drawerText = await getDrawerText();
    assert.match(drawerText, /Pack Extension/);
    await signOut();
  });
});
