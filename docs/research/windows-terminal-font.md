# Set the Windows Terminal font from a script

Edit the Windows user's Windows Terminal `settings.json`. On Terminal 1.10 or later, set the installed family name at **`profiles.defaults.font.face`**. This changes every profile that inherits its face, including generated profiles. It does **not** overwrite a face already set on an individual profile. [Microsoft Learn: appearance profile settings][appearance]

Merge this fragment into the existing file; do not replace the file with it:

```json
{
  "profiles": {
    "defaults": {
      "font": { "face": "Hack Nerd Font Mono" }
    }
  }
}
```

## Inherit or force

- **Set a shared default (recommended for the installer).** Change only the face in `profiles.defaults`; keep any existing size, weight, OpenType options, and user profile overrides. A profile containing only `font.size`, for example, still inherits the default face. Terminal resolves each font property separately, preferring the user profile's explicit value over its parents. [Profile font inheritance][font-parents] · [Setting resolution][inheritance]
- **Force the face for all profiles.** Set the default and then update each explicit face in `profiles.list` to the same value. Leave entries with no face alone: they already inherit the desired face. Alternatively, remove each explicit face if those profiles should also follow future default changes. Don't remove the profile entry or the entire `font` object, and don't substitute `null` for removal: current Terminal deserializes a null font face as an empty string. [Profile layering][layering] · [Font setting loader][font-loader] · [String deserialization][font-null]
- **Handle legacy font keys without changing other preferences.** Pre-1.10 used `fontFace`, `fontSize`, and `fontWeight` directly on a profile. Current Terminal reads these only when that same profile or defaults object has **no** `font` member. If you create `profiles.defaults.font` in legacy settings, carry active `fontSize` and `fontWeight` into `font.size` and `font.weight`. In force mode update a legacy per-profile `fontFace` in place, or remove it to inherit, rather than adding a `font` object that would mask the other legacy values. If an entry already has `font`, its sibling legacy keys are ignored. [Version note][appearance] · [Font setting loader][font-loader]

Terminal adds generated profiles (such as WSL) and profiles from fragments before applying the user defaults. Those defaults outrank inherited values supplied by the built-in profile, generator, or fragment; explicit per-profile values in the user's file still win. You don't need to enumerate or edit generators, fragment files, or `state.json`. If you need to address one existing profile, reuse its GUID and keep its existing `source`; Terminal merges by GUID, not display name. Fragment `updates` also targets a GUID and is not an all-profiles setting. [Dynamic profiles][dynamic] · [Load sequence][load] · [Profile layering][layering] · [GUID matching][matching] · [Fragment extensions][fragments]

## Find the settings file for the intended installation

| Installation            | User settings file                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Packaged Stable         | `%LOCALAPPDATA%\Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json`                        |
| Packaged Preview        | `%LOCALAPPDATA%\Packages\Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe\LocalState\settings.json`                 |
| Unpackaged, nonportable | `%LOCALAPPDATA%\Microsoft\Windows Terminal\settings.json`                                                         |
| Unpackaged, portable    | `<Terminal install directory>\settings\settings.json` when the `.portable` marker is beside the Terminal binaries |

The first three paths are documented in [Microsoft Learn][settings-file]; the portable path and package redirection are in [Terminal's path resolver][path-resolver]. Packaged Canary has its [own package identity][canary-manifest], so look under that package family's `LocalState` if you support it too. To confirm the exact file, open the target Terminal's dropdown and hold **Shift** while selecting **Settings**. **Alt** opens the generated `defaults.json`, which Terminal ignores when edited. [Microsoft Learn: settings JSON file][settings-file]

Use the target Windows account's `LOCALAPPDATA` (not a different account's or WSL's), and an explicit file path for portable or nonstandard installs. More than one settings file may exist. For installer autodetection, check only the installations you mean to support and skip missing files rather than guessing or pre-creating them. On first run Terminal generates its own file, and current nonportable Preview/Canary can import Stable's settings if theirs don't exist yet. [Terminal first-run code][load]

## TypeScript example for this repository

Use the `jsonc-parser` dependency already in [package.json](../../package.json). Terminal settings can contain comments and trailing commas; parse the existing text, edit nested JSON paths, and skip the write if the text didn't change. The repository's [JSONC helper](../../src/config/jsonc.ts) currently edits **literal top-level keys**, so passing `"profiles.defaults.font.face"` to it would create the wrong key. Extend that helper with path-aware edits for an integration, retaining its comment and formatting handling, or use `modify` and `applyEdits` directly. [Terminal JSON reader][json-reader] · [JsonCpp reader defaults][jsoncpp] · [Microsoft's JSONC parser API][jsonc-parser]

For a one-off, copy the example to `set-terminal-font.ts` at the repository root and pass the existing file and installed font family. Add `--force` only to overwrite explicit faces. For example, from PowerShell with a detected Stable installation:

```powershell
$settings = Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json'
node .\set-terminal-font.ts $settings 'Hack Nerd Font Mono'
```

The example uses the repository's [config file helpers](../../src/config/files.ts) for a one-time `.bak` backup and a same-directory temporary write followed by rename. It expects an existing UTF-8 settings object and leaves malformed or ambiguous edited objects unchanged. It refuses to overwrite the old top-level `profiles` array shape; if you encounter one, first move the array intact into the `list` member of a `profiles` object, then run the script. Terminal itself can still read the old shape. [Terminal settings shape parser][profiles-shapes] · [Terminal UTF-8 reader][utf8-reader]

```ts
import {
  applyEdits,
  getNodeValue,
  modify,
  parseTree,
  type Node,
  type ParseError,
} from "jsonc-parser";

import { backupConfigFile, readConfigFile, writeConfigFile } from "./src/config/files.ts";

function properties(node: Node | undefined, label: string) {
  const result = new Map<string, Node>();
  if (!node) return result;
  if (node.type !== "object") throw new Error(`Expected ${label} to be an object`);

  for (const property of node.children ?? []) {
    const [key, value] = property.children!;
    if (result.has(key.value)) throw new Error(`Duplicate key ${label}.${key.value}`);
    result.set(key.value, value);
  }
  return result;
}

function withFontFace(original: string, family: string, force: boolean) {
  const bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
  let text = original.slice(bom.length);
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: true });
  if (errors.length || !root) throw new Error("Expected valid Windows Terminal JSONC");

  const indent = text.match(/^[\t ]+(?=")/m)?.[0] ?? "    ";
  const formattingOptions = {
    insertSpaces: !indent.includes("\t"),
    tabSize: indent.length,
    eol: text.includes("\r\n") ? "\r\n" : "\n",
  };
  function set(path: (string | number)[], value: unknown) {
    text = applyEdits(text, modify(text, path, value, { formattingOptions }));
  }

  const profiles = properties(properties(root, "settings").get("profiles"), "profiles");
  const defaults = properties(profiles.get("defaults"), "profiles.defaults");
  const defaultFont = defaults.get("font");
  const fontPath = ["profiles", "defaults", "font"];
  if (!defaultFont || defaultFont.type === "null") {
    const font: Record<string, unknown> = { face: family };
    if (!defaultFont) {
      for (const [legacy, modern] of [
        ["fontSize", "size"],
        ["fontWeight", "weight"],
      ]) {
        const value = defaults.get(legacy);
        if (value) font[modern] = getNodeValue(value);
      }
    }
    set(fontPath, font);
  } else if (properties(defaultFont, "profiles.defaults.font").get("face")?.value !== family) {
    set([...fontPath, "face"], family);
  }

  const list = profiles.get("list");
  if (list && list.type !== "array") throw new Error("Expected profiles.list to be an array");
  if (force) {
    (list?.children ?? []).forEach((entry, index) => {
      const label = `profiles.list[${index}]`;
      const profile = properties(entry, label);
      const font = profile.get("font");
      const path = ["profiles", "list", index];
      if (!font) {
        const face = profile.get("fontFace");
        if (face && face.value !== family) set([...path, "fontFace"], family);
      } else if (font.type !== "null") {
        const face = properties(font, `${label}.font`).get("face");
        if (face && face.value !== family) set([...path, "font", "face"], family);
      }
    });
  }

  return bom + text;
}

const [path, family, mode] = process.argv.slice(2);
if (!path || !family?.trim() || (mode !== undefined && mode !== "--force")) {
  throw new Error('Usage: node set-terminal-font.ts <settings.json> "<family>" [--force]');
}
const file = await readConfigFile(path);
if (file.text === undefined || file.encoding !== "utf8") {
  throw new Error(`Expected an existing UTF-8 settings file: ${path}`);
}
const updated = withFontFace(file.text, family, mode === "--force");
if (updated !== file.text) {
  await backupConfigFile(file);
  await writeConfigFile(file, updated);
}
```

For installer integration, pass the registered `fonts.terminal` family from [the app configurator context](../../src/apps/types.ts) rather than hard-coding it. The setting selects an installed font by name; it doesn't install a font, and Terminal attempts to fall back to Consolas if it can't find the requested family. The [documented `wt` CLI][wt-cli] has no persistent font setting or `--font-face` option. Don't change the PowerShell profile, Starship settings, or Windows Console Host registry to set this Terminal preference. [Microsoft Learn: font face][appearance]

Avoid saving from Terminal's Settings UI or an editor during the read–modify–write. Current Terminal watches settings-file modifications and renames, so there is no need to script a restart just to reload settings. Check the target installation in a fresh tab; if a newly registered font isn't available yet, close and reopen that Terminal. [Terminal settings watcher][watcher]

**Verification scope:** checked Microsoft Learn's source and Microsoft's Terminal implementation. Ran the example on temporary settings files on Linux, covering default and force modes, legacy font keys, JSONC comments and trailing commas, BOM and CRLF, backups, repeat runs, and rejection of malformed input. No Windows GUI, package detection, or font registration was exercised here.

[appearance]: https://learn.microsoft.com/en-us/windows/terminal/customize-settings/profile-appearance#font-face
[canary-manifest]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/CascadiaPackage/Package-Can.appxmanifest#L20-L24
[dynamic]: https://learn.microsoft.com/en-us/windows/terminal/dynamic-profiles
[font-loader]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/FontConfig.cpp#L68-L105
[font-null]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/JsonUtils.h#L505-L531
[font-parents]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/Profile.cpp#L239-L266
[fragments]: https://learn.microsoft.com/en-us/windows/terminal/json-fragment-extensions#profile-guids
[inheritance]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/IInheritable.h#L115-L136
[json-reader]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/CascadiaSettingsSerialization.cpp#L782-L795
[jsoncpp]: https://github.com/open-source-parsers/jsoncpp/blob/master/src/lib_json/json_reader.cpp#L2004-L2016
[jsonc-parser]: https://github.com/microsoft/node-jsonc-parser#api
[layering]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/CascadiaSettingsSerialization.cpp#L507-L517
[load]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/CascadiaSettingsSerialization.cpp#L1226-L1311
[matching]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/CascadiaSettingsSerialization.cpp#L1088-L1129
[path-resolver]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/FileUtils.cpp#L11-L59
[profiles-shapes]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalSettingsModel/CascadiaSettingsSerialization.cpp#L1036-L1044
[settings-file]: https://learn.microsoft.com/en-us/windows/terminal/install#settings-json-file
[utf8-reader]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/inc/til/io.h#L108-L136
[watcher]: https://github.com/microsoft/terminal/blob/8ca70c978e5d08341afb62843bb20520cf04c900/src/cascadia/TerminalApp/AppLogic.cpp#L270-L310
[wt-cli]: https://learn.microsoft.com/en-us/windows/terminal/command-line-arguments#options-and-commands
