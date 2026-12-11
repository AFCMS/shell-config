import {
  applyEdits,
  modify,
  parseTree,
  type FormattingOptions,
  type Node,
  type ParseError,
} from "jsonc-parser";

import { backupConfigFile, readConfigFile, writeConfigFile, type ConfigFile } from "./files.ts";

export function getJsoncProperty(object: Node | undefined, key: string, path: string) {
  if (object && object.type !== "object") {
    throw new Error(
      `Expected an object for setting ${key} in ${path}. The file was left unchanged.`,
    );
  }
  const properties = object?.children?.filter((property) => property.children?.[0]?.value === key);
  if (properties && properties.length > 1) {
    throw new Error(`Duplicate setting ${key} in ${path}. The file was left unchanged.`);
  }
  return properties?.[0]?.children?.[1];
}

/** Edit a JSONC document while retaining its encoding, formatting, and first backup. */
export async function editJsoncConfig(
  file: ConfigFile,
  edit: (text: string, root: Node | undefined, formatting: FormattingOptions) => string,
  { createIfEmpty = false }: { readonly createIfEmpty?: boolean } = {},
): Promise<boolean> {
  const bom = file.text?.startsWith("\uFEFF") ? "\uFEFF" : "";
  let text = file.text?.slice(bom.length) ?? "";
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: true, allowEmptyContent: true });
  if (errors.length || (root && root.type !== "object")) {
    throw new Error(
      `Expected a JSONC settings object in ${file.path}. The file was left unchanged.`,
    );
  }
  if (!root && !createIfEmpty) return false;

  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const indent = text.match(/^[\t ]+(?=")/m)?.[0] ?? "  ";
  const formattingOptions = {
    insertSpaces: !indent.includes("\t"),
    tabSize: indent.length,
    eol,
  };
  if (!root) text += (text && !text.endsWith("\n") ? eol : "") + "{}" + eol;

  const updated = bom + edit(text, root, formattingOptions);
  if (file.text === updated) return false;
  await backupConfigFile(file);
  await writeConfigFile(file, updated);
  return true;
}

/** Merge literal top-level settings without discarding JSONC comments or unrelated values. */
export async function updateJsoncConfig(
  path: string,
  settings: Readonly<Record<string, unknown>>,
): Promise<boolean> {
  return editJsoncConfig(
    await readConfigFile(path),
    (text, root, formattingOptions) => {
      for (const [key, value] of Object.entries(settings)) {
        getJsoncProperty(root, key, path);
        text = applyEdits(text, modify(text, [key], value, { formattingOptions }));
      }
      return text;
    },
    { createIfEmpty: true },
  );
}
