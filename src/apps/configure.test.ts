import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";

import { parse } from "jsonc-parser";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { runCommand } from "../command.ts";
import { which } from "../linux/utils/which.ts";
import { configureApps } from "./configure.ts";
import type { AppConfigContext } from "./types.ts";

vi.mock("../command.ts");
vi.mock("../linux/utils/which.ts");

let context: AppConfigContext;
let homeDir: string;

beforeEach(async () => {
  homeDir = await mkdtemp(join(tmpdir(), "shell-config-apps-test-"));
  context = {
    system: {
      os: "linux",
      distro: "ubuntu",
      packageManager: "deb",
      versionId: "26.04",
      arch: "x86_64",
      user: "alice",
      homeDir,
    },
    fonts: { terminal: "Hack Nerd Font Mono", editor: "FiraCode Nerd Font Mono" },
  };
  vi.stubEnv("XDG_CONFIG_HOME", undefined);
  vi.stubEnv("APPDATA", undefined);
  vi.stubEnv("LOCALAPPDATA", undefined);
  vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", undefined);
  vi.mocked(which).mockReset();
  vi.mocked(runCommand).mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(homeDir, { recursive: true, force: true });
});

test("leaves absent apps alone", async () => {
  await configureApps(context);
  expect(await readdir(homeDir)).toEqual([]);
  expect(runCommand).not.toHaveBeenCalled();
});

test("configures native and Flatpak Ptyxis at 10 points in their own settings environments", async () => {
  vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/unused-in-test");
  const gjs = join(homeDir, "gjs");
  const flatpak = join(homeDir, "flatpak");
  vi.mocked(which).mockResolvedValueOnce(gjs).mockResolvedValueOnce(flatpak);
  vi.mocked(runCommand).mockResolvedValue({
    code: 0,
    success: true,
    stderr: "",
    stdout: "configured\n",
    signal: null,
  });

  await configureApps(context);

  const commands = vi.mocked(runCommand).mock.calls.map(([command, args]) => [command, args]);
  expect(commands).toEqual([
    [gjs, ["-c", expect.any(String), "Hack Nerd Font Mono 10"]],
    [flatpak, ["info", "app.devsuite.Ptyxis"]],
    [
      flatpak,
      [
        "run",
        "--command=gjs",
        "app.devsuite.Ptyxis",
        "-c",
        expect.any(String),
        "Hack Nerd Font Mono 10",
      ],
    ],
  ]);
});

test("does not run a Ptyxis Flatpak that is not installed", async () => {
  vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/unused-in-test");
  const flatpak = join(homeDir, "flatpak");
  vi.mocked(which).mockResolvedValueOnce(null).mockResolvedValueOnce(flatpak);
  vi.mocked(runCommand).mockResolvedValue({
    code: 1,
    success: false,
    stderr: "not installed",
    stdout: "",
    signal: null,
  });

  await configureApps(context);

  expect(runCommand).toHaveBeenCalledTimes(1);
  expect(runCommand).toHaveBeenCalledWith(
    flatpak,
    ["info", "app.devsuite.Ptyxis"],
    expect.anything(),
  );
});

test.each(["font-name", "use-system-font"])(
  "does not change either Ptyxis font preference when %s was explicitly saved at its default",
  async (savedKey) => {
    vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/unused-in-test");
    vi.mocked(which).mockResolvedValueOnce(join(homeDir, "gjs")).mockResolvedValueOnce(null);
    vi.mocked(runCommand).mockResolvedValue({
      code: 0,
      success: true,
      stderr: "",
      stdout: "",
      signal: null,
    });

    await configureApps(context);

    expect(runCommand).toHaveBeenCalledTimes(1);
    const [, args] = vi.mocked(runCommand).mock.calls[0];
    const defaultValue = { equal: () => true };
    const getUserValue = vi.fn<(key: string) => typeof defaultValue | null>((key) =>
      key === savedKey ? defaultValue : null,
    );
    const delay = vi.fn<() => void>();
    const schema = {
      has_key: () => true,
      get_key: () => ({ get_default_value: () => defaultValue }),
    };

    runInNewContext(args![1], {
      ARGV: [args![2]],
      imports: {
        gi: {
          Gio: {
            SettingsSchemaSource: { get_default: () => ({ lookup: () => schema }) },
            Settings: class {
              is_writable = () => true;
              get_user_value = getUserValue;
              get_value = () => defaultValue;
              delay = delay;
            },
          },
        },
      },
    });

    expect(getUserValue).toHaveBeenCalledWith(savedKey);
    expect(delay).not.toHaveBeenCalled();
  },
);

test("configures detected VS Code and Insiders user settings for the installed fonts", async () => {
  for (const name of ["Code", "Code - Insiders"]) {
    const userDir = join(homeDir, ".config", name, "User");
    await mkdir(userDir, { recursive: true });
    await writeFile(
      join(userDir, "settings.json"),
      '{\n  // Keep my settings\n  "workbench.colorTheme": "Default Dark Modern",\n  "terminal.integrated.fontFamily": "old font",\n}\n',
    );
  }

  await configureApps(context);
  for (const name of ["Code", "Code - Insiders"]) {
    const text = await readFile(join(homeDir, ".config", name, "User", "settings.json"), "utf8");
    expect(text).toContain("// Keep my settings");
    expect(parse(text)).toEqual({
      "workbench.colorTheme": "Default Dark Modern",
      "terminal.integrated.minimumContrastRatio": 1,
      "terminal.integrated.enableImages": true,
      "terminal.integrated.gpuAcceleration": "on",
      "terminal.integrated.fontFamily": "'Hack Nerd Font Mono', monospace",
      "editor.fontFamily": "'FiraCode Nerd Font Mono', monospace",
    });
  }
});

test.each([
  ["linux", "XDG_CONFIG_HOME"],
  ["windows", "APPDATA"],
] as const)("uses an absolute %s app data directory", async (os, env) => {
  if (os === "windows") {
    context = { ...context, system: { os, arch: "x86_64", user: "alice", homeDir } };
  }
  const configDir = join(homeDir, "custom config");
  vi.stubEnv(env, configDir);
  const userDir = join(configDir, "Code", "User");
  await mkdir(userDir, { recursive: true });
  await configureApps(context);
  expect(parse(await readFile(join(userDir, "settings.json"), "utf8"))).toMatchObject({
    "terminal.integrated.fontFamily": "'Hack Nerd Font Mono', monospace",
  });
});

test.each([
  ["linux", "XDG_CONFIG_HOME", ".config"],
  ["windows", "APPDATA", "AppData/Roaming"],
] as const)("uses the target home for %s when app data is relative", async (os, env, fallback) => {
  if (os === "windows") {
    context = { ...context, system: { os, arch: "x86_64", user: "alice", homeDir } };
  }
  vi.stubEnv(env, "relative");
  const userDir = join(homeDir, fallback, "Code", "User");
  await mkdir(userDir, { recursive: true });
  await configureApps(context);
  expect(parse(await readFile(join(userDir, "settings.json"), "utf8"))).toMatchObject({
    "editor.fontFamily": "'FiraCode Nerd Font Mono', monospace",
  });
});

describe("Windows Terminal", () => {
  beforeEach(() => {
    context = { ...context, system: { os: "windows", arch: "x86_64", user: "alice", homeDir } };
  });

  test("sets shared font defaults for detected installations and leaves profile overrides alone", async () => {
    const appData = join(homeDir, "local app data");
    const portable = join(homeDir, "portable");
    vi.stubEnv("LOCALAPPDATA", appData);
    vi.mocked(which).mockResolvedValue(join(portable, "WindowsTerminal.exe"));

    const paths = [
      join(
        appData,
        "Packages",
        "Microsoft.WindowsTerminal_8wekyb3d8bbwe",
        "LocalState",
        "settings.json",
      ),
      join(
        appData,
        "Packages",
        "Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe",
        "LocalState",
        "settings.json",
      ),
      join(
        appData,
        "Packages",
        "Microsoft.WindowsTerminalCanary_8wekyb3d8bbwe",
        "LocalState",
        "settings.json",
      ),
      join(appData, "Microsoft", "Windows Terminal", "settings.json"),
      join(portable, "settings", "settings.json"),
    ];
    const original = [
      "\uFEFF{",
      "\t// Keep my layout",
      '\t"profiles": {',
      '\t\t"defaults": { "font": { "weight": "bold" } },',
      '\t\t"list": [{ "name": "Custom", "font": { "face": "Iosevka", "size": 18 } }],',
      "\t},",
      "}",
      "",
    ].join("\r\n");
    for (const path of paths) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, original);
    }
    await writeFile(join(portable, ".portable"), "");

    await configureApps(context);
    expect(which).toHaveBeenCalledWith("WindowsTerminal");
    for (const path of paths) {
      const text = await readFile(path, "utf8");
      expect(text).toContain("\t// Keep my layout\r\n");
      expect(text.startsWith("\uFEFF")).toBe(true);
      expect(text.replaceAll("\r\n", "")).not.toContain("\n");
      expect(parse(text.slice(1))).toEqual({
        profiles: {
          defaults: { font: { face: "Hack Nerd Font Mono", size: 10, weight: "bold" } },
          list: [{ name: "Custom", font: { face: "Iosevka", size: 18 } }],
        },
      });
      expect(await readFile(path + ".bak", "utf8")).toBe(original);
    }

    const first = await stat(paths[0]);
    await configureApps(context);
    expect((await stat(paths[0])).mtimeMs).toBe(first.mtimeMs);
    expect(console.log).toHaveBeenCalledTimes(paths.length);
  });

  test.each([
    [{ font: { face: "Cascadia Mono", size: 12 } }, { font: { face: "Cascadia Mono", size: 12 } }],
    [{ font: { face: "Iosevka" } }, { font: { face: "Iosevka", size: 10 } }],
    [{ font: { size: 16 } }, { font: { size: 16, face: "Hack Nerd Font Mono" } }],
    [
      { fontFace: "Cascadia Mono", fontSize: 12 },
      { fontFace: "Cascadia Mono", fontSize: 12 },
    ],
    [
      { fontSize: 16, fontWeight: "bold" },
      { fontSize: 16, fontWeight: "bold", fontFace: "Hack Nerd Font Mono" },
    ],
  ])(
    "preserves explicitly saved modern and legacy font defaults: %j",
    async (defaults, expected) => {
      const dir = join(homeDir, "AppData", "Local", "Microsoft", "Windows Terminal");
      const path = join(dir, "settings.json");
      const original = JSON.stringify({ profiles: { defaults } });
      await mkdir(dir, { recursive: true });
      await writeFile(path, original);
      vi.stubEnv("LOCALAPPDATA", "relative");

      await configureApps(context);

      const text = await readFile(path, "utf8");
      expect(parse(text)).toEqual({ profiles: { defaults: expected } });
      const unchanged = JSON.stringify(defaults) === JSON.stringify(expected);
      expect(text === original).toBe(unchanged);
      expect((await readdir(dir)).sort()).toEqual(
        unchanged ? ["settings.json"] : ["settings.json", "settings.json.bak"],
      );
    },
  );

  test("migrates a legacy profile list without losing its contents or comments", async () => {
    const dir = join(homeDir, "AppData", "Local", "Microsoft", "Windows Terminal");
    const path = join(dir, "settings.json");
    await mkdir(dir, { recursive: true });
    await writeFile(
      path,
      '{\n  "profiles": [\n    // Keep this profile\n    { "name": "Legacy", "fontSize": 16 },\n  ],\n}\n',
    );

    await configureApps(context);

    const text = await readFile(path, "utf8");
    expect(text).toContain("// Keep this profile");
    expect(parse(text)).toEqual({
      profiles: {
        defaults: { font: { face: "Hack Nerd Font Mono", size: 10 } },
        list: [{ name: "Legacy", fontSize: 16 }],
      },
    });
  });

  test("does not create settings for a terminal that has not run", async () => {
    const localState = join(
      homeDir,
      "AppData",
      "Local",
      "Packages",
      "Microsoft.WindowsTerminal_8wekyb3d8bbwe",
      "LocalState",
    );
    await mkdir(localState, { recursive: true });

    await configureApps(context);

    expect(await readdir(localState)).toEqual([]);
  });

  test("leaves ambiguous font defaults unchanged", async () => {
    const dir = join(homeDir, "AppData", "Local", "Microsoft", "Windows Terminal");
    const path = join(dir, "settings.json");
    const original = '{"profiles":{"defaults":{"font":{"face":"Cascadia Mono","face":"Iosevka"}}}}';
    await mkdir(dir, { recursive: true });
    await writeFile(path, original);

    await expect(configureApps(context)).rejects.toThrow("Duplicate setting face");
    expect(await readFile(path, "utf8")).toBe(original);
    await expect(stat(path + ".bak")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
