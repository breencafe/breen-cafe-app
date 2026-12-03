import { Platform } from 'react-native';

/** Saves a binary Uint8Array (e.g. .xlsx) on Web (download) or Native (cache + Share sheet). */
export async function saveBinaryFile(filename: string, bytes: Uint8Array, mimeType: string): Promise<void> {
  if (Platform.OS === 'web') {
    const g = globalThis as unknown as {
      Blob: new (parts: Uint8Array[], opts: { type: string }) => unknown;
      URL: { createObjectURL: (b: unknown) => string; revokeObjectURL: (u: string) => void };
      document: { createElement: (t: string) => { href: string; download: string; click: () => void }; body: { appendChild: (n: unknown) => void; removeChild: (n: unknown) => void } };
    };
    const url = g.URL.createObjectURL(new g.Blob([bytes], { type: mimeType }));
    const a = g.document.createElement('a');
    a.href = url;
    a.download = filename;
    g.document.body.appendChild(a);
    a.click();
    g.document.body.removeChild(a);
    g.URL.revokeObjectURL(url);
    return;
  }

  /* eslint-disable @typescript-eslint/no-require-imports */
  const FS = require('expo-file-system') as {
    File: new (...p: unknown[]) => { exists: boolean; uri: string; create: () => void; write: (b: Uint8Array) => void; delete: () => void };
    Paths: { cache: unknown };
  };
  const Sharing = require('expo-sharing') as typeof import('expo-sharing');
  /* eslint-enable @typescript-eslint/no-require-imports */

  const file = new FS.File(FS.Paths.cache, filename);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
  }
}
