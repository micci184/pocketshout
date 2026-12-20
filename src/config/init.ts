import { constants as fsConstants } from "node:fs";
import { copyFile, lstat, mkdir, unlink } from "node:fs/promises";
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
  let isSymlink = false;
  try {
    const info = await lstat(resolvedOut);
    exists = true;
    isSymlink = info.isSymbolicLink();
    if (info.isDirectory()) {
      throw new Error(
        `Output path '${resolvedOut}' is a directory. Specify a file path (e.g. '${path.join(rawOut, "product.yaml")}').`,
      );
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      throw err;
    }
  }

  if (exists && !options.force) {
    if (isSymlink) {
      throw new Error(
        `Refusing to overwrite symlink at '${resolvedOut}'. Pass --force to replace it.`,
      );
    }
    throw new Error(
      `Config file already exists at '${resolvedOut}'. Pass --force to overwrite it.`,
    );
  }

  const templatePath = path.resolve(options.templatePath ?? DEFAULT_PRODUCT_TEMPLATE);
  await mkdir(path.dirname(resolvedOut), { recursive: true });

  if (exists && isSymlink && options.force) {
    await unlink(resolvedOut);
  }

  try {
    await copyFile(
      templatePath,
      resolvedOut,
      options.force ? 0 : fsConstants.COPYFILE_EXCL,
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EEXIST") {
      throw new Error(
        `Config file already exists at '${resolvedOut}'. Pass --force to overwrite it.`,
        { cause: err },
      );
    }
    throw err;
  }

  return {
    outFile: resolvedOut,
    overwritten: exists,
  };
}
