export type OutputFolderChoice = {
  directory: FileSystemDirectoryHandle;
  name: string;
};

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
};

type PermissionedDirectoryHandle = FileSystemDirectoryHandle & {
  requestPermission?: (options: { mode: "readwrite" }) => Promise<PermissionState>;
};

export function supportsFolderSaving(): boolean {
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function";
}

export async function chooseOutputFolder(): Promise<FileSystemDirectoryHandle> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error("Folder saving is not available in this browser.");
  const root = await picker.call(window, { mode: "readwrite" });
  const permissioned = root as PermissionedDirectoryHandle;
  const permission = permissioned.requestPermission
    ? await permissioned.requestPermission({ mode: "readwrite" })
    : "granted";
  if (permission !== "granted") {
    throw new Error("Write permission was not granted for the selected folder.");
  }
  return root;
}

async function entryExists(
  root: FileSystemDirectoryHandle,
  name: string,
): Promise<boolean> {
  try {
    await root.getDirectoryHandle(name);
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") {
      return false;
    }
    throw error;
  }
}

export async function createUniqueOutputFolder(
  root: FileSystemDirectoryHandle,
): Promise<OutputFolderChoice> {
  const date = new Date();
  const stamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
    "-",
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
    String(date.getSeconds()).padStart(2, "0"),
  ].join("");
  const base = `Vids-Clip-Cutter-${stamp}-${crypto.randomUUID().slice(0, 8)}`;
  for (let suffix = 0; suffix < 100; suffix += 1) {
    const name = suffix === 0 ? base : `${base}-${suffix}`;
    if (await entryExists(root, name)) continue;
    try {
      return { directory: await root.getDirectoryHandle(name, { create: true }), name };
    } catch (error) {
      if (error instanceof DOMException && error.name === "TypeMismatchError") {
        continue;
      }
      throw error;
    }
  }
  throw new Error("A unique output folder could not be created.");
}

export async function saveClipToFolder(
  directory: FileSystemDirectoryHandle,
  name: string,
  blob: Blob,
): Promise<void> {
  try {
    await directory.getFileHandle(name);
    throw new Error("An output file with this name already exists.");
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError")) {
      throw error;
    }
  }
  const file = await directory.getFileHandle(name, { create: true });
  const writable = await file.createWritable({ keepExistingData: false });
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => undefined);
    await directory.removeEntry(name).catch(() => undefined);
    throw error;
  }
}
