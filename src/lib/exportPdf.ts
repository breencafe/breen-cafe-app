import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

function injectWebToolbar(html: string, filename: string): string {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const htmlName = safeName.replace(/\.pdf$/i, '.html');
  const bar = `
<div class="no-print" style="position:sticky;top:0;z-index:9999;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 18px;background:#4B2208;color:#fff;font-family:-apple-system,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,0.18);">
  <div style="font-weight:700;font-size:13px;">Breen Cafe Report · ${safeName}</div>
  <div style="display:flex;gap:8px;">
    <button onclick="window.print()" style="background:#EABA7D;color:#2A1A0E;border:none;border-radius:8px;padding:7px 14px;font-weight:700;cursor:pointer;font-size:12px;">Print / Save PDF</button>
    <button onclick="(function(){var b=new Blob([document.documentElement.outerHTML],{type:'text/html;charset=utf-8'});var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='${htmlName}';a.click();})()" style="background:rgba(255,255,255,0.16);color:#fff;border:1px solid rgba(255,255,255,0.25);border-radius:8px;padding:7px 12px;font-weight:600;cursor:pointer;font-size:12px;">Download HTML</button>
  </div>
</div>
<style>@media print { .no-print { display: none !important; } }</style>`;
  if (html.includes('<body>')) return html.replace('<body>', `<body>${bar}`);
  return bar + html;
}

/**
 * Web: opens an interactive print-ready preview tab with Print / Save PDF & Download HTML controls
 * (falling back to file download if pop-ups are blocked).
 * Native (iOS/Android): generates a PDF file and opens the OS share sheet (WhatsApp, Email, Drive, Files).
 */
export async function exportPdf(html: string, filename: string): Promise<void> {
  if (Platform.OS === 'web') {
    const enhanced = injectWebToolbar(html, filename);
    const w = window.open('', '_blank');
    if (w) {
      w.document.write(enhanced);
      w.document.close();
      w.focus();
      setTimeout(() => w.print(), 350);
      return;
    }
    // Pop-up blocked fallback: download HTML report directly so the user is never stuck
    const blob = new Blob([enhanced], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.replace(/\.pdf$/i, '.html');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return;
  }
  const { uri } = await Print.printToFileAsync({ html });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: filename, UTI: 'com.adobe.pdf' });
  }
}
