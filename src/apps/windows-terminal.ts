import { stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

import { applyEdits, modify } from "jsonc-parser";

import { readConfigFile } from "../config/files.ts";
import { editJsoncConfig, getJsoncProperty } from "../config/jsonc.ts";
import { which } from "../linux/utils/which.ts";
import type { AppConfigurator } from "./types.ts";

const packages = [
  "Microsoft.WindowsTerminal_8wekyb3d8bbwe",
  "Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe",
  "Microsoft.WindowsTerminalCanary_8wekyb3d8bbwe",
] as const;

async function configureFont(path: string, family: string): Promise<void> {
  const file = await readConfigFile(path);
  if (file.text === undefined) return;
  if (file.encoding !== "utf8") {
    throw new Error(
      `Expected UTF-8 Windows Terminal settings in ${path}. The file was left unchanged.`,
    );
  }

  const changed = await editJsoncConfig(file, (text, root, formattingOptions) => {
    const profiles = getJsoncProperty(root, "profiles", path);
    const defaults =
      profiles?.type === "array" ? undefined : getJsoncProperty(profiles, "defaults", path);
    const font = getJsoncProperty(defaults, "font", path);
    if (font?.type === "null") return text;

    // Adding a font object would hide any existing legacy font settings.
    const legacy =
      !font &&
      ["fontFace", "fontSize", "fontWeight"].some(
        (key) => getJsoncProperty(defaults, key, path) !== undefined,
      );
    const fontPath = legacy ? ["profiles", "defaults"] : ["profiles", "defaults", "font"];
    const desired = legacy ? { fontFace: family, fontSize: 10 } : { face: family, size: 10 };

    if (profiles?.type === "array") {
      // Move the existing profile list verbatim, including its comments.
      const { offset, length } = profiles;
      const end = offset + length;
      text = `${text.slice(0, offset)}{"list": ${text.slice(offset, end)}}${text.slice(end)}`;
    }

    for (const [key, value] of Object.entries(desired)) {
      if (getJsoncProperty(legacy ? defaults : font, key, path)) continue;
      text = applyEdits(text, modify(text, [...fontPath, key], value, { formattingOptions }));
    }
    return text;
  });
  if (changed) console.log(`Configured Windows Terminal font defaults at ${path}.`);
}

export const configureWindowsTerminal: AppConfigurator = async ({ system, fonts }) => {
  if (system.os !== "windows") return;

  const configured = process.env.LOCALAPPDATA;
  const localAppData =
    configured && isAbsolute(configured) ? configured : join(system.homeDir, "AppData", "Local");
  const paths = packages.map((name) =>
    join(localAppData, "Packages", name, "LocalState", "settings.json"),
  );
  paths.push(join(localAppData, "Microsoft", "Windows Terminal", "settings.json"));

  const executable = await which("WindowsTerminal");
  if (executable) {
    const directory = dirname(executable);
    const marker = await stat(join(directory, ".portable")).catch((error: unknown) => {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    });
    if (marker?.isFile()) paths.push(join(directory, "settings", "settings.json"));
  }

  for (const path of paths) await configureFont(path, fonts.terminal);
};
