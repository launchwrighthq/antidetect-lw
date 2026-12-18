// The data folder that main.ts gives the core (public open-source spec 2.3, D3, R3).

import { join, resolve } from "node:path";
import { DATA_FOLDER_NAME, moveOldDataFolder, OLD_DATA_FOLDER_NAME } from "./dataFolderMove.ts";
import { repointDataFolderPaths } from "./dataFolderPaths.ts";

// The folder move runs only for the default folder, also when an installer names it.
export async function resolveDataDir(
  home: string,
  envDir: string | undefined,
  log: (line: string) => void,
): Promise<string> {
  const defaultDir = join(home, DATA_FOLDER_NAME);
  if (envDir !== undefined && resolve(envDir) !== defaultDir) return envDir;
  const dataDir = await moveOldDataFolder(home, log);
  if (dataDir !== defaultDir) return dataDir;
  const repointed = repointDataFolderPaths(dataDir, join(home, OLD_DATA_FOLDER_NAME));
  if (repointed > 0) log(`data folder: ${repointed} app.db paths now name ${dataDir}`);
  return dataDir;
}
