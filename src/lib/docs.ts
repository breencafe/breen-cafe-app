import * as DocumentPicker from 'expo-document-picker';
import { Linking } from 'react-native';
import { fin } from './financeApi';
import type { DocEntity } from './financeTypes';
import { buildDocPath, checkDoc, guessMime } from './financeUi';
import { supabase } from './supabase';

const BUCKET = 'finance-docs';
const unique = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10));

/** Pick a PDF or photo, store it privately under the branch folder, and register it against the record. Returns the file name, or null if cancelled. */
export async function pickAndUpload(entity: DocEntity, entityId: string, locationId: number): Promise<string | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  const mime = a.mimeType && a.mimeType !== 'image/*' ? a.mimeType : guessMime(a.name);
  const problem = checkDoc(mime, a.size ?? 0);
  if (problem) throw new Error(problem);
  const blob = await (await fetch(a.uri)).blob();
  const path = buildDocPath(locationId, entity, unique(), a.name);
  const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false });
  if (up.error) throw new Error(up.error.message);
  await fin.registerDoc(entity, entityId, path, a.name, mime);
  return a.name;
}

/** Opens a stored file through a short-lived private link (5 minutes). */
export async function openDocument(path: string): Promise<void> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file');
  await Linking.openURL(data.signedUrl);
}
