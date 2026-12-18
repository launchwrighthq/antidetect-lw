// Saves a file the page built, through an anchor download (cookie-import-export spec 2.10, R25).
// A browser puts the download where its own setting says, so the page can name only the file.
// The desktop shell marks the page with window.__ANTIDETECT_SHELL__, saves each download in the
// Downloads folder and answers the full path in a DOM event (app/shell/src-tauri/src/downloads.rs).

export interface SavedFile {
  filename: string;
  // The full path the shell saved to. Null in a browser, and in a shell that cannot tell.
  path: string | null;
}

interface ShellMarker {
  downloadEvent: string;
}

interface ShellDownloadDetail {
  url: string;
  path: string | null;
  success: boolean;
}

declare global {
  interface Window {
    __ANTIDETECT_SHELL__?: ShellMarker;
  }
}

export const SHELL_ANSWER_TIMEOUT_MS = 30_000;

export function saveFile(blob: Blob, filename: string): Promise<SavedFile> {
  const url = URL.createObjectURL(blob);
  const shell = window.__ANTIDETECT_SHELL__;
  if (shell === undefined) {
    clickDownload(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 0);
    return Promise.resolve({ filename, path: null });
  }
  return new Promise<SavedFile>((resolve, reject) => {
    const finish = (result: SavedFile | Error) => {
      clearTimeout(timer);
      window.removeEventListener(shell.downloadEvent, onAnswer);
      URL.revokeObjectURL(url);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const onAnswer = (event: Event) => {
      const detail = (event as CustomEvent<ShellDownloadDetail>).detail;
      if (detail?.url !== url) return;
      if (detail.success) finish({ filename, path: detail.path });
      else finish(new Error(`The desktop app could not save ${filename}.`));
    };
    const timer = setTimeout(
      () => finish(new Error(`The desktop app did not say where it saved ${filename}.`)),
      SHELL_ANSWER_TIMEOUT_MS,
    );
    window.addEventListener(shell.downloadEvent, onAnswer);
    clickDownload(url, filename);
  });
}

// The anchor never enters the document.
function clickDownload(url: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
}
