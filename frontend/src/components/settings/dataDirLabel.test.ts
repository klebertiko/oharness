import { describe, expect, it } from "vitest";
import { APP_DATA_FOLDER, defaultDataDirLabel, detectOsFamily } from "./dataDirLabel";

describe("detectOsFamily", () => {
  it("recognises Windows from platform or user agent", () => {
    expect(detectOsFamily("", "Win32")).toBe("windows");
    expect(detectOsFamily("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "")).toBe("windows");
  });

  it("recognises macOS", () => {
    expect(detectOsFamily("", "MacIntel")).toBe("mac");
    expect(detectOsFamily("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "")).toBe("mac");
  });

  it("falls back to linux", () => {
    expect(detectOsFamily("Mozilla/5.0 (X11; Linux x86_64)", "Linux x86_64")).toBe("linux");
  });
});

describe("defaultDataDirLabel", () => {
  it("uses the documented folder name on each OS", () => {
    expect(defaultDataDirLabel("windows")).toBe(`%LOCALAPPDATA%\\${APP_DATA_FOLDER}`);
    expect(defaultDataDirLabel("mac")).toBe(`~/Library/Application Support/${APP_DATA_FOLDER}`);
    expect(defaultDataDirLabel("linux")).toBe(`~/.local/share/${APP_DATA_FOLDER}`);
  });
});
