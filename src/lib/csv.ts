import { Platform, Share } from 'react-native';

import { toCsv, eat } from './csvCore';
export { toCsv, eat };
export type { Cell } from './csvCore';

/**
 * Saves CSV text as a file and opens the share sheet (native) or downloads it (web).
 * Falls back to sharing the plain text if the file modules are unavailable.
 */
export async function saveCsv(filename: string, csv: string): Promise<void> {
  const text = `\uFEFF${csv}`;   // BOM so Excel reads UTF-8 correctly
  if (Platform.OS === 'web') {
    const g = globalThis as unknown as {
      Blob: new (parts: string[], opts: { type: string }) => unknown;
      URL: { createObjectURL: (b: unknown) => string; revokeObjectURL: (u: string) => void };
      document: { createElement: (t: string) => { href: string; download: string; click: () => void }; body: { appendChild: (n: unknown) => void; removeChild: (n: unknown) => void } };
    };
    const url = g.URL.createObjectURL(new g.Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = g.document.createElement('a');
    a.href = url; a.download = filename;
    g.document.body.appendChild(a); a.click(); g.document.body.removeChild(a);
    g.URL.revokeObjectURL(url);
    return;
  }
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const FS = require('expo-file-system') as {
      File: new (...p: unknown[]) => { exists: boolean; uri: string; create: () => void; write: (t: string) => void; delete: () => void };
      Paths: { cache: unknown };
    };
    const Sharing = require('expo-sharing') as typeof import('expo-sharing');
    /* eslint-enable @typescript-eslint/no-require-imports */
    const file = new FS.File(FS.Paths.cache, filename);
    if (file.exists) file.delete();
    file.create();
    file.write(text);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: filename, UTI: 'public.comma-separated-values-text' });
      return;
    }
  } catch { /* fall through to plain-text sharing */ }
  await Share.share({ title: filename, message: csv });
}
