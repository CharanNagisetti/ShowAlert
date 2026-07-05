import dotenv from "dotenv";
import path from "node:path";

dotenv.config();

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function numberEnv(name, fallback) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
  return value;
}

export const config = {
  botToken: required("BOT_TOKEN"),
  allowedUserIds: required("ALLOWED_USER_IDS")
    .split(",")
    .map((id) => Number(id.trim()))
    .filter(Number.isInteger),
  headless: (process.env.HEADLESS ?? "true").toLowerCase() !== "false",
  maxMonitors: numberEnv("MAX_MONITORS", 3),
  storageFile: path.resolve(process.env.STORAGE_FILE ?? "storage/monitors.json"),
  browserProfileDir: path.resolve(process.env.BROWSER_PROFILE_DIR ?? "browser-profile"),
  navigationTimeoutMs: numberEnv("NAVIGATION_TIMEOUT_MS", 60000),
  actionTimeoutMs: numberEnv("ACTION_TIMEOUT_MS", 30000)
};

if (config.allowedUserIds.length === 0) {
  throw new Error("ALLOWED_USER_IDS must contain at least one Telegram user id");
}
