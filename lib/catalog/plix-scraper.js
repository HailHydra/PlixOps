import fs from "node:fs/promises";
import path from "node:path";

const PLIX_COLLECTION_URL = "https://www.plixlife.com/collection/r-all-products/302";
const CATALOG_FILE_PATH = path.join(process.cwd(), "data", "plix-products.json");
const SCRAPE_TIMEOUT_MS = 8000;

function inferProductCategory(name = "", rawCategory = "") {
  const combined = `${name} ${rawCategory}`.toLowerCase();
  if (/\bjoyun\b/.test(combined)) return "Joyun";
  if (/\b(b2g2|buy 2 get 2|combo)\b/.test(combined)) return "B2G2";
  if (/\b(hair|rosemary|scalp|shampoo|conditioner|biotin|dandruff|follicle|anti-hairfall)\b/.test(combined)) {
    return "Hair";
  }
  if (
    /\b(skin|glowy|dewy|guava|pineapple|jamun|pomegranate|avocado|watermelon|sunscreen|cleanser|moisturizer|face|acne|serum|collagen|niacinamide|retinol|under eye|hyaluronic|salicylic|vitamin c|pigment)\b/.test(
      combined
    )
  ) {
    return "Skin";
  }
  return "Nutra";
}

function cleanProductName(raw = "") {
  return String(raw)
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isLikelyProductName(name = "") {
  if (!name || name.length < 3 || name.length > 140) return false;
  const lower = name.toLowerCase();
  if (
    [
      "all products",
      "shop all",
      "add to cart",
      "buy now",
      "view all",
      "login",
      "sign in",
      "plix",
      "home",
      "filter",
      "sort by",
    ].includes(lower)
  ) {
    return false;
  }
  return /[a-zA-Z]{2,}/.test(name);
}

function extractFromJsonValue(node, results) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) extractFromJsonValue(item, results);
    return;
  }

  const candidateName = node.name || node.title || node.productName || node.product_name;
  const looksLikeProduct =
    node["@type"] === "Product" ||
    Boolean(node.slug || node.uid || node.price || node.variants || node.brand || node.action?.page?.type === "product");

  if (typeof candidateName === "string" && looksLikeProduct) {
    const cleaned = cleanProductName(candidateName);
    if (isLikelyProductName(cleaned)) {
      const rawCat =
        typeof node.category === "string"
          ? node.category
          : node.category?.name || node.categories?.[0]?.name || "";
      results.push({
        name: cleaned,
        category: inferProductCategory(cleaned, rawCat),
      });
    }
  }

  for (const value of Object.values(node)) {
    if (value && typeof value === "object") {
      extractFromJsonValue(value, results);
    }
  }
}

export function parsePlixProductsFromHtml(html = "") {
  const found = [];

  // 1. JSON-LD blocks
  const ldJsonMatches = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of ldJsonMatches) {
    try {
      const parsed = JSON.parse(match[1].trim());
      extractFromJsonValue(parsed, found);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  // 2. Embedded Next.js / storefront state JSON
  const nextDataMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (nextDataMatch?.[1]) {
    try {
      const parsed = JSON.parse(nextDataMatch[1].trim());
      extractFromJsonValue(parsed, found);
    } catch {
      // Ignore malformed __NEXT_DATA__
    }
  }

  // 3. Fallback: product links / headings in HTML
  const productAnchorMatches = html.matchAll(
    /<a[^>]+href=["'][^"']*\/product\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi
  );
  for (const match of productAnchorMatches) {
    const text = cleanProductName(match[1]);
    if (isLikelyProductName(text)) {
      found.push({
        name: text,
        category: inferProductCategory(text),
      });
    }
  }

  const deduped = [];
  const seen = new Set();
  for (const item of found) {
    const key = item.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}

export async function readCatalogFile() {
  try {
    const raw = await fs.readFile(CATALOG_FILE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      meta: parsed.meta || {
        source: PLIX_COLLECTION_URL,
        sourceLabel: "Plix official product catalogue",
      },
      products: Array.isArray(parsed.products) ? parsed.products : [],
    };
  } catch {
    return {
      meta: {
        source: PLIX_COLLECTION_URL,
        sourceLabel: "Plix official product catalogue",
      },
      products: [],
    };
  }
}

export async function scrapeAndSyncPlixCatalog() {
  const existing = await readCatalogFile();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SCRAPE_TIMEOUT_MS);

  try {
    const response = await fetch(PLIX_COLLECTION_URL, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Plix catalog returned HTTP ${response.status}`);
    }

    const html = await response.text();
    const scrapedProducts = parsePlixProductsFromHtml(html);

    const byName = new Map();
    for (const prod of existing.products) {
      if (prod?.name) {
        byName.set(prod.name.toLowerCase(), prod);
      }
    }

    let addedCount = 0;
    for (const prod of scrapedProducts) {
      const key = prod.name.toLowerCase();
      if (!byName.has(key)) {
        byName.set(key, prod);
        addedCount += 1;
      }
    }

    const mergedProducts = [...byName.values()];
    const nowIso = new Date().toISOString();
    const updatedCatalog = {
      meta: {
        ...existing.meta,
        source: PLIX_COLLECTION_URL,
        asOf: nowIso.slice(0, 10),
        lastScrapedAt: nowIso,
        scrapedCount: scrapedProducts.length,
        addedCount,
      },
      products: mergedProducts,
    };

    try {
      await fs.writeFile(CATALOG_FILE_PATH, JSON.stringify(updatedCatalog, null, 2), "utf8");
    } catch {
      // Ignore write failures on read-only environments
    }

    return {
      ...updatedCatalog,
      status: "ok",
    };
  } catch (error) {
    return {
      ...existing,
      status: "fallback",
      error: error?.message || "Scrape failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function ensurePlixCatalogScrapedOnce() {
  if (!globalThis.__plixCatalogScrapeState) {
    globalThis.__plixCatalogScrapeState = {
      started: false,
      promise: null,
      result: null,
    };
  }

  const state = globalThis.__plixCatalogScrapeState;
  if (!state.started) {
    state.started = true;
    state.promise = scrapeAndSyncPlixCatalog().then((res) => {
      state.result = res;
      return res;
    });
  }

  return state.promise;
}
