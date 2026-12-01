import fs from "node:fs";
import path from "node:path";
import type {
  PersistOptions,
  PersistResult,
  SavedDocRecord,
  SkippedDocRecord,
  WorkspaceDocRecord,
  WorkspaceSinkPort,
} from "../../core/ports/storage.port.js";

export class WorkspaceFileSinkAdapter implements WorkspaceSinkPort {
  public async persist(
    docs: readonly WorkspaceDocRecord[],
    options: PersistOptions,
  ): Promise<PersistResult> {
    const writtenFiles: SavedDocRecord[] = [];
    const skippedFiles: SkippedDocRecord[] = [];

    const targetBaseDir = path.resolve(options.outDir);
    const targetBasePrefix = targetBaseDir.endsWith(path.sep)
      ? targetBaseDir
      : `${targetBaseDir}${path.sep}`;

    for (const doc of docs) {
      const fullPath = path.resolve(targetBaseDir, doc.relativePath);

      // Path traversal containment check (F01 / MAT-02)
      if (!fullPath.startsWith(targetBasePrefix)) {
        skippedFiles.push({
          path: fullPath,
          relativePath: doc.relativePath,
          reason: "Security violation: Path traversal detected outside target base directory",
        });
        continue;
      }

      if (fs.existsSync(fullPath) && !options.overwrite) {
        skippedFiles.push({
          path: fullPath,
          relativePath: doc.relativePath,
          reason: "File already exists and overwrite is disabled",
        });
        continue;
      }

      const parentDir = path.dirname(fullPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }

      const buffer = Buffer.from(doc.content, "utf8");
      fs.writeFileSync(fullPath, buffer);

      writtenFiles.push({
        path: fullPath,
        relativePath: doc.relativePath,
        bytes: buffer.byteLength,
      });
    }

    return {
      writtenFiles,
      skippedFiles,
    };
  }
}

export { WorkspaceFileSinkAdapter as WorkspaceFileSink };
