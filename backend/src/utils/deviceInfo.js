const clean = (value, max = 80) =>
  String(value || "")
    .replace(/[\u0000-\u001f<>]/g, "")
    .trim()
    .slice(0, max);

// অ্যাপ ডিভাইসের নাম encodeURIComponent করে পাঠাবে (বাংলা/emoji থাকতে পারে)
const decode = (value) => {
  try {
    return decodeURIComponent(value || "");
  } catch {
    return "";
  }
};

const findIn = (ua, list) => list.find(([re]) => re.test(ua))?.[1] || "";

export const getDeviceInfo = (req) => {
  const ua = req.get("user-agent") || "";

  const os = findIn(ua, [
    [/android/i, "Android"],
    [/iphone|ipad|ipod/i, "iOS"],
    [/windows/i, "Windows"],
    [/mac os/i, "macOS"],
    [/linux/i, "Linux"],
  ]);
  const browser = findIn(ua, [
    [/edg\//i, "Edge"],
    [/opr\//i, "Opera"],
    [/firefox|fxios/i, "Firefox"],
    [/chrome|crios/i, "Chrome"],
    [/safari/i, "Safari"],
  ]);

  const appPlatform = clean(req.get("x-platform"), 10).toLowerCase();
  const isApp = ["android", "ios"].includes(appPlatform);

  return {
    deviceId: clean(req.get("x-device-id"), 100) || undefined,
    deviceName:
      clean(decode(req.get("x-device-name"))) ||
      [browser, os].filter(Boolean).join(" · ") ||
      "Unknown device",
    platform: isApp ? appPlatform : browser ? "web" : "unknown",
    os: clean(req.get("x-os-version"), 40) || os,
    browser: isApp ? "" : browser,
    appVersion: clean(req.get("x-app-version"), 20),
    ip: clean(req.ip, 60),
  };
};
