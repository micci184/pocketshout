import { access, copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PRODUCT_TEMPLATE = path.resolve(__dirname, "../../templates/product.example.yaml");

export interface InitProductConfigOptions {
  outFile?: string;
  force?: boolean;
  templatePath?: string;
}

export interface InitProductConfigResult {
  outFile: string;
  overwritten: boolean;
}

export async function initProductConfig(
  options: InitProductConfigOptions = {},
): Promise<InitProductConfigResult> {
  const rawOut = options.outFile?.trim() || "product.yaml";
  if (rawOut.includes("\0")) {
    throw new Error(`Invalid output path: '${rawOut}'`);
  }

  const resolvedOut = path.resolve(rawOut);
  let exists = false;
  try {
    await access(resolvedOut);
    exists = true;
  } catch {
    exists = false;
  }

  if (exists) {
    const info = await stat(resolvedOut);
    if (info.isDirectory()) {
      throw new Error(
        `Output path '${resolvedOut}' is a directory. Specify a file path (e.g. '${path.join(rawOut, "product.yaml")}').`,
      );
    }
    if (!options.force) {
      throw new Error(
        `Config file already exists at '${resolvedOut}'. Pass --force to overwrite it.`,
      );
    }
  }

  const templatePath = path.resolve(options.templatePath ?? DEFAULT_PRODUCT_TEMPLATE);
  await mkdir(path.dirname(resolvedOut), { recursive: true });
  await copyFile(templatePath, resolvedOut);

  return {
    outFile: resolvedOut,
    overwritten: exists,
  };
}
