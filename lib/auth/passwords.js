import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const PASSWORDS_FILE = path.join(process.cwd(), ".data", "user-passwords.json");

async function readPasswordMap() {
  try {
    const raw = await readFile(PASSWORDS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPasswordHash(password, storedHash) {
  const [salt, keyHex] = String(storedHash || "").split(":");
  if (!salt || !keyHex) return false;
  const derived = scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== storedBuf.length) return false;
  return timingSafeEqual(derived, storedBuf);
}

export async function setLocalUserPassword(email, newPassword) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) throw new Error("Email is required");
  const map = await readPasswordMap();
  map[normalized] = {
    hash: hashPassword(newPassword),
    updatedAt: new Date().toISOString(),
  };
  await mkdir(path.dirname(PASSWORDS_FILE), { recursive: true });
  await writeFile(PASSWORDS_FILE, JSON.stringify(map, null, 2), "utf8");
}

export async function checkLocalUserPassword(email, password) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) return { hasCustomPassword: false, valid: false };
  const map = await readPasswordMap();
  const entry = map[normalized];
  if (!entry?.hash) return { hasCustomPassword: false, valid: false };
  return {
    hasCustomPassword: true,
    valid: verifyPasswordHash(password, entry.hash),
  };
}
