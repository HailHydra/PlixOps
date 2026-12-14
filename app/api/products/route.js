import { NextResponse } from "next/server";
import {
  ensurePlixCatalogScrapedOnce,
  readCatalogFile,
  scrapeAndSyncPlixCatalog,
} from "@/lib/catalog/plix-scraper";

export async function GET() {
  try {
    const scrapePromise = ensurePlixCatalogScrapedOnce();
    const timeoutFallback = new Promise((resolve) =>
      setTimeout(async () => {
        const cached = await readCatalogFile();
        resolve({ ...cached, status: "pending" });
      }, 3000)
    );

    const catalog = await Promise.race([scrapePromise, timeoutFallback]);
    return NextResponse.json({
      products: catalog.products || [],
      meta: catalog.meta || {},
      status: catalog.status || "ok",
    });
  } catch (error) {
    const fallback = await readCatalogFile();
    return NextResponse.json({
      products: fallback.products || [],
      meta: fallback.meta || {},
      status: "fallback",
      error: error?.message || "Could not load Plix products",
    });
  }
}

export async function POST() {
  const catalog = await scrapeAndSyncPlixCatalog();
  return NextResponse.json({
    products: catalog.products || [],
    meta: catalog.meta || {},
    status: catalog.status || "ok",
  });
}
