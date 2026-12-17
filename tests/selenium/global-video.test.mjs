import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Builder, By, until } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";

const BASE_URL = process.env.BASE_URL || "http://localhost:4500";
const TIMEOUT_MS = 35000;

const TEST_PASSWORD = process.env.E2E_PASSWORD || "";
const USERS = {
  brand: {
    email: process.env.E2E_BRAND_EMAIL || "sanjeet@plixlife.com",
    password: process.env.E2E_BRAND_PASSWORD || TEST_PASSWORD,
  },
  content: {
    email: process.env.E2E_CONTENT_EMAIL || "himani@plixlife.com",
    password: process.env.E2E_CONTENT_PASSWORD || TEST_PASSWORD,
  },
  video: {
    email: process.env.E2E_VIDEO_EMAIL || "aman@plixlife.com",
    password: process.env.E2E_VIDEO_PASSWORD || TEST_PASSWORD,
  },
  performance: {
    email: process.env.E2E_PERFORMANCE_EMAIL || "perf@plixlife.com",
    password: process.env.E2E_PERFORMANCE_PASSWORD || TEST_PASSWORD,
  },
};

let driver;
let devServer = null;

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

async function signInAs(roleKey) {
  const creds = USERS[roleKey];
  if (!creds?.email || !creds?.password) {
    throw new Error(
      `Missing credentials for '${roleKey}'. Set E2E_PASSWORD (or E2E_${roleKey.toUpperCase()}_EMAIL and E2E_${roleKey.toUpperCase()}_PASSWORD).`
    );
  }

  await driver.manage().deleteAllCookies().catch(() => {});
  await driver.get(`${BASE_URL}/login`);

  const emailInput = await driver.wait(until.elementLocated(By.css('input[type="email"]')), TIMEOUT_MS);
  await emailInput.clear();
  await emailInput.sendKeys(creds.email);

  const passwordInputs = await driver.findElements(By.css('input[type="password"]'));
  if (passwordInputs.length > 0) {
    await passwordInputs[0].clear();
    await passwordInputs[0].sendKeys(creds.password);
  }

  const submitBtn = await driver.findElement(By.css("button.button.primary"));
  await submitBtn.click();

  try {
    await driver.wait(async () => {
      const currentUrl = await driver.getCurrentUrl();
      if (!currentUrl.includes("/login")) return true;
      const alerts = await driver.findElements(By.css('.login-message[role="alert"]'));
      if (alerts.length > 0) {
        const msg = await alerts[0].getText();
        if (msg.trim()) throw new Error(`Login error for ${creds.email}: ${msg.trim()}`);
      }
      return false;
    }, TIMEOUT_MS);
    await driver.wait(until.elementLocated(By.css(".user-button")), TIMEOUT_MS);
  } catch (err) {
    const url = await driver.getCurrentUrl().catch(() => "unknown");
    throw new Error(`signInAs(${roleKey}: ${creds.email}) failed at url=${url}: ${err.message}`);
  }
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

describe("Global Video End-to-End Flow", { timeout: 240000 }, () => {
  const runId = Date.now();
  const globalHookTitle = `Global Hook ${runId}`;
  const brandReferenceUrl = "https://www.instagram.com/reel/global-example-ref";
  const brandComments = `Global market guidelines ${runId}`;
  const scriptDocUrl = `https://docs.google.com/document/d/1GlobalScript${runId}/edit`;
  const driveVideoId = `1GlobalVideo${runId}`;
  const driveVideoUrl = `https://drive.google.com/file/d/${driveVideoId}/view`;
  const drivePreviewUrl = `https://drive.google.com/file/d/${driveVideoId}/preview`;
  const finalFolderUrl = `https://drive.google.com/drive/folders/1GlobalMaster${runId}`;
  const editorNotes = `Global 9:16 1080x1920 cut ${runId}`;

  before(async () => {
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
  });

  it("1. exposes Global brief type and all Global content formats in New Brief modal", async () => {
    await signInAs("brand");
    await clickWhenReady(By.xpath('//button[contains(., "New brief")]'));

    const modal = await driver.wait(until.elementLocated(By.css(".new-brief-modal")), TIMEOUT_MS);
    const briefTypeSelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Brief Type")]]//select')
    );
    await briefTypeSelect.findElement(By.css('option[value="global"]')).click();

    const formatSelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Content Format")]]//select')
    );
    const expectedFormats = [
      "Global English",
      "Regional VO",
      "Localized Subtitles",
      "International Cut",
      "Other",
    ];
    for (const format of expectedFormats) {
      const opt = await formatSelect.findElements(By.css(`option[value="${format}"]`));
      assert.ok(opt.length > 0, `Expected Global content format '${format}' to be available`);
    }

    const submitBtn = await modal.findElement(By.css('button[type="submit"]'));
    assert.match(await submitBtn.getText(), /Send to Content Team/i);

    await modal.findElement(By.xpath('.//button[normalize-space(.)="Cancel"]')).click();
    await driver.wait(until.stalenessOf(modal), TIMEOUT_MS);
    await signOut();
  });

  it("2. completes full Global Video flow: Brand -> Content -> Brand -> Video -> Brand -> Final Drive -> Performance Live", async () => {
    // 1. Brand creates a Global brief (select Product first so Global briefType sets category to Global)
    await signInAs("brand");
    await clickWhenReady(By.xpath('//button[contains(., "New brief")]'));

    const modal = await driver.wait(until.elementLocated(By.css(".new-brief-modal")), TIMEOUT_MS);
    await modal.findElement(By.css('input[placeholder*="3 Seconds to Clear Skin"]')).sendKeys(globalHookTitle);

    await modal.findElement(By.css(".product-combobox-input-box input")).click();
    const firstProduct = await driver.wait(until.elementLocated(By.css(".product-combobox-item")), TIMEOUT_MS);
    await firstProduct.click();

    const briefTypeSelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Brief Type")]]//select')
    );
    await briefTypeSelect.findElement(By.css('option[value="global"]')).click();

    const formatSelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Content Format")]]//select')
    );
    await formatSelect.findElement(By.css('option[value="Global English"]')).click();

    const prioritySelect = await modal.findElement(
      By.xpath('.//label[.//span[contains(text(), "Priority")]]//select')
    );
    await prioritySelect.findElement(By.css('option[value="P0"]')).click();

    await modal.findElement(By.css('input[placeholder*="Instagram link"]')).sendKeys(brandReferenceUrl);
    await modal.findElement(By.css('textarea[placeholder*="comments"]')).sendKeys(brandComments);

    await modal.findElement(By.xpath('.//button[contains(., "Send to Content Team")]')).click();
    await driver.wait(until.stalenessOf(modal), TIMEOUT_MS);
    await signOut();

    // 2. Content Team picks up the unassigned Global brief & submits Google Docs script
    await signInAs("content");
    await openTaskByTitle(globalHookTitle);
    const contentDrawerText = await getDrawerText();
    assert.match(contentDrawerText, /Global/);
    assert.match(contentDrawerText, /Global English/);
    assert.match(contentDrawerText, new RegExp(brandComments));

    const hookField = await driver.wait(
      until.elementLocated(By.css('input[placeholder="Enter the hook name"]')),
      TIMEOUT_MS
    );
    await hookField.clear();
    await hookField.sendKeys(globalHookTitle);
    await driver.findElement(By.css('input[placeholder*="docs.google.com/document"]')).sendKeys(scriptDocUrl);

    const submitScriptBtn = await clickWhenReady(By.xpath('//button[contains(., "Send script to Brand Team")]'));
    await driver.wait(until.stalenessOf(submitScriptBtn), TIMEOUT_MS);
    await signOut();

    // 3. Brand Team reviews & approves the Global script
    await signInAs("brand");
    await openTaskByTitle(globalHookTitle, "Script Approval");
    const scriptLinkEl = await driver.wait(
      until.elementLocated(By.css(`.drawer a[href="${scriptDocUrl}"]`)),
      TIMEOUT_MS
    );
    assert.ok(scriptLinkEl, "Brand Script Approval drawer must display the Global script link");

    const approveScriptBtn = await clickWhenReady(By.xpath('//button[contains(., "Approve Script")]'));
    await driver.wait(until.stalenessOf(approveScriptBtn), TIMEOUT_MS);
    await signOut();

    // 4. Video Team filters/verifies Global task & submits Drive video cut
    await signInAs("video");
    const categoryFilter = await driver.wait(
      until.elementLocated(By.css('select[aria-label="Filter cards by category"]')),
      TIMEOUT_MS
    );
    const globalFilterOpt = await categoryFilter.findElements(By.css('option[value="Global"]'));
    assert.ok(globalFilterOpt.length > 0, "Global category filter must exist on Video dashboard");

    await openTaskByTitle(globalHookTitle);
    const videoScriptLink = await driver.wait(
      until.elementLocated(By.css(`.drawer a[href="${scriptDocUrl}"]`)),
      TIMEOUT_MS
    );
    assert.ok(videoScriptLink, "Video drawer must receive approved Global script link");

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

    // 5. Brand Team verifies Drive preview & approves Global video
    await signInAs("brand");
    await openTaskByTitle(globalHookTitle, "Video Review");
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

    // 6. Video Team submits Final Master Drive folder link to Performance Team
    await signInAs("video");
    await openTaskByTitle(globalHookTitle);
    const finalFolderInput = await driver.wait(
      until.elementLocated(By.css('input[placeholder*="drive.google.com/drive/folders"]')),
      TIMEOUT_MS
    );
    await finalFolderInput.sendKeys(finalFolderUrl);

    const sendToPerfBtn = await clickWhenReady(By.xpath('//button[contains(., "Send to Performance Team")]'));
    await driver.wait(until.stalenessOf(sendToPerfBtn), TIMEOUT_MS);
    await signOut();

    // 7. Performance Team verifies approved preview & marks Global video Live
    await signInAs("performance");
    await openTaskByTitle(globalHookTitle);
    const perfPreviewIframe = await driver.wait(
      until.elementLocated(By.css(`iframe[src="${drivePreviewUrl}"]`)),
      TIMEOUT_MS
    );
    assert.ok(perfPreviewIframe, "Performance drawer must display the approved Global video preview");

    const goLiveBtn = await clickWhenReady(By.xpath('//button[contains(., "Go Live")]'));
    await driver.wait(until.stalenessOf(goLiveBtn), TIMEOUT_MS);
    await signOut();
  });
});
