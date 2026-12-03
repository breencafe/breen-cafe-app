import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';
import * as Print from 'expo-print';
import { exportPdf } from './exportPdf';
import { METHOD_LABEL, ugx } from './money';
import { receiptHtml } from './receipt';
import { TYPE_LABEL } from './theme';
import { dateTimeOf } from './time';
import type { Order, Settings } from './types';

const STORAGE_KEY = 'breen_bt_printer_v1';

export type PrinterConnectionType = 'bluetooth' | 'usb' | 'serial' | 'system';

export interface BluetoothPrinterConfig {
  enabled: boolean;
  autoPrintOnOrder: boolean;
  connectionType: PrinterConnectionType;
  paperWidthMm: 58 | 80;
  printerName: string;
  androidMode: 'rawbt' | 'system';
  serialBaudRate: 9600 | 19200 | 38400 | 115200;
  feedLines: number;
}

export const DEFAULT_BT_CONFIG: BluetoothPrinterConfig = {
  enabled: false,
  autoPrintOnOrder: true,
  connectionType: 'bluetooth',
  paperWidthMm: 58,
  printerName: '',
  androidMode: 'rawbt',
  serialBaudRate: 9600,
  feedLines: 4,
};

export async function getBluetoothPrinterConfig(): Promise<BluetoothPrinterConfig> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_BT_CONFIG;
    return { ...DEFAULT_BT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_BT_CONFIG;
  }
}

export async function saveBluetoothPrinterConfig(
  patch: Partial<BluetoothPrinterConfig>,
): Promise<BluetoothPrinterConfig> {
  const next = { ...(await getBluetoothPrinterConfig()), ...patch };
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

// ---------------------------------------------------------------------------
// Web Bluetooth (BLE) state & helpers
// ---------------------------------------------------------------------------

const PRINTER_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];

interface WebBleCharacteristic {
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValue: (data: BufferSource) => Promise<void>;
}

interface WebBleDevice {
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryServices: () => Promise<
        Array<{ getCharacteristics: () => Promise<WebBleCharacteristic[]> }>
      >;
    }>;
    disconnect: () => void;
  };
}

let activeWebDevice: WebBleDevice | null = null;
let activeWebChar: WebBleCharacteristic | null = null;

// ---------------------------------------------------------------------------
// WebUSB (Corded USB POS Thermal Printer) state & helpers
// ---------------------------------------------------------------------------

interface WebUsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}

interface WebUsbInterface {
  interfaceNumber: number;
  alternates: Array<{
    interfaceClass: number;
    endpoints: WebUsbEndpoint[];
  }>;
}

interface WebUsbDevice {
  productName?: string;
  manufacturerName?: string;
  opened: boolean;
  configuration?: { interfaces: WebUsbInterface[] } | null;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: BufferSource) => Promise<{ status: string }>;
}

let activeUsbDevice: WebUsbDevice | null = null;
let activeUsbEndpoint: number | null = null;

// ---------------------------------------------------------------------------
// Web Serial (USB-to-Serial / COM Corded POS Printer) state & helpers
// ---------------------------------------------------------------------------

interface WebSerialPort {
  readable?: unknown;
  writable?: {
    getWriter: () => {
      write: (chunk: Uint8Array) => Promise<void>;
      releaseLock: () => void;
    };
  } | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
}

let activeSerialPort: WebSerialPort | null = null;

export function isWebBluetoothSupported(): boolean {
  return Platform.OS === 'web' && typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function isWebUsbSupported(): boolean {
  return Platform.OS === 'web' && typeof navigator !== 'undefined' && 'usb' in navigator;
}

export function isWebSerialSupported(): boolean {
  return Platform.OS === 'web' && typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function getConnectedWebPrinterName(): string | null {
  if (activeWebDevice?.gatt?.connected && activeWebChar) {
    return `BLE: ${activeWebDevice.name || 'Bluetooth Printer'}`;
  }
  if (activeUsbDevice?.opened && activeUsbEndpoint !== null) {
    return `USB: ${activeUsbDevice.productName || activeUsbDevice.manufacturerName || 'USB Printer'}`;
  }
  if (activeSerialPort?.writable) {
    return 'Serial: Connected COM Printer';
  }
  return null;
}

export async function disconnectWebBluetoothPrinter(): Promise<void> {
  try {
    if (activeWebDevice?.gatt?.connected) activeWebDevice.gatt.disconnect();
  } catch { /* ignore */ }
  activeWebDevice = null;
  activeWebChar = null;

  try {
    if (activeUsbDevice?.opened) await activeUsbDevice.close();
  } catch { /* ignore */ }
  activeUsbDevice = null;
  activeUsbEndpoint = null;

  try {
    if (activeSerialPort) await activeSerialPort.close();
  } catch { /* ignore */ }
  activeSerialPort = null;
}

async function resolveWritableCharacteristic(device: WebBleDevice): Promise<WebBleCharacteristic> {
  if (!device.gatt) throw new Error('Bluetooth GATT is unavailable on this device.');
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  for (const svc of services) {
    const chars = await svc.getCharacteristics();
    const writable =
      chars.find((c) => c.properties?.writeWithoutResponse) ??
      chars.find((c) => c.properties?.write);
    if (writable) return writable;
  }
  throw new Error('No writable print characteristic found on this Bluetooth device.');
}

export async function connectWebBluetoothPrinter(): Promise<string> {
  if (!isWebBluetoothSupported()) {
    throw new Error('Web Bluetooth is not supported in this browser. Use Chrome or Edge over HTTPS/localhost.');
  }
  const nav = navigator as unknown as {
    bluetooth: {
      requestDevice: (opts: { acceptAllDevices?: boolean; optionalServices?: string[] }) => Promise<WebBleDevice>;
    };
  };
  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: PRINTER_SERVICE_UUIDS,
  });
  const char = await resolveWritableCharacteristic(device);
  activeWebDevice = device;
  activeWebChar = char;
  const name = device.name || 'Bluetooth Printer';
  await saveBluetoothPrinterConfig({ enabled: true, connectionType: 'bluetooth', printerName: name });
  return `BLE: ${name}`;
}

export async function connectWebUsbPrinter(): Promise<string> {
  if (!isWebUsbSupported()) {
    throw new Error('WebUSB is not supported in this browser. Use Chrome or Edge over HTTPS/localhost.');
  }
  const nav = navigator as unknown as {
    usb: {
      requestDevice: (opts: { filters: Array<{ classCode?: number }> }) => Promise<WebUsbDevice>;
    };
  };
  // classCode 7 is standard USB Printer class; empty filters fallback lets user pick any USB thermal printer
  const device = await nav.usb.requestDevice({ filters: [] });
  if (!device.opened) await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const interfaces = device.configuration?.interfaces ?? [];
  let chosenIf: number | null = null;
  let chosenEp: number | null = null;

  // Prefer USB Printer Class (7), otherwise any interface with a bulk OUT endpoint
  for (const iface of interfaces) {
    for (const alt of iface.alternates) {
      const outEp = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk')
        ?? alt.endpoints.find((e) => e.direction === 'out');
      if (outEp && (alt.interfaceClass === 7 || chosenEp === null)) {
        chosenIf = iface.interfaceNumber;
        chosenEp = outEp.endpointNumber;
        if (alt.interfaceClass === 7) break;
      }
    }
    if (chosenIf !== null && chosenEp !== null) break;
  }

  if (chosenIf === null || chosenEp === null) {
    throw new Error('No writable USB bulk-out endpoint found on this printer.');
  }
  await device.claimInterface(chosenIf);
  activeUsbDevice = device;
  activeUsbEndpoint = chosenEp;
  const name = device.productName || device.manufacturerName || 'USB POS Printer';
  await saveBluetoothPrinterConfig({ enabled: true, connectionType: 'usb', printerName: name });
  return `USB: ${name}`;
}

export async function connectWebSerialPrinter(baudRate = 9600): Promise<string> {
  if (!isWebSerialSupported()) {
    throw new Error('Web Serial is not supported in this browser. Use Chrome or Edge over HTTPS/localhost.');
  }
  const nav = navigator as unknown as {
    serial: {
      requestPort: () => Promise<WebSerialPort>;
    };
  };
  const port = await nav.serial.requestPort();
  if (!port.writable) {
    await port.open({ baudRate });
  }
  activeSerialPort = port;
  await saveBluetoothPrinterConfig({
    enabled: true,
    connectionType: 'serial',
    serialBaudRate: baudRate as BluetoothPrinterConfig['serialBaudRate'],
    printerName: `Serial (${baudRate} baud)`,
  });
  return `Serial (${baudRate} baud)`;
}

async function writeBleChunks(char: WebBleCharacteristic, bytes: Uint8Array): Promise<void> {
  const CHUNK = 20;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.slice(i, i + CHUNK);
    if (char.properties?.writeWithoutResponse && char.writeValueWithoutResponse) {
      await char.writeValueWithoutResponse(slice);
    } else {
      await char.writeValue(slice);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

async function writeUsbBytes(device: WebUsbDevice, endpoint: number, bytes: Uint8Array): Promise<void> {
  const CHUNK = 512;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.slice(i, i + CHUNK);
    await device.transferOut(endpoint, slice);
  }
}

async function writeSerialBytes(port: WebSerialPort, bytes: Uint8Array): Promise<void> {
  if (!port.writable) throw new Error('Serial port is not writable.');
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// ESC/POS Thermal Receipt Builder (58mm = 32 cols, 80mm = 48 cols)
// ---------------------------------------------------------------------------

function toAscii(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u00B7/g, '|')
    .replace(/[^\x20-\x7E\n]/g, ' ');
}

function padRow(left: string, right: string, cols: number): string[] {
  const l = toAscii(left).trim();
  const r = toAscii(right).trim();
  if (l.length + 1 + r.length <= cols) {
    return [l + ' '.repeat(cols - l.length - r.length) + r];
  }
  const lines: string[] = [];
  let rem = l;
  while (rem.length > cols) {
    lines.push(rem.slice(0, cols));
    rem = rem.slice(cols);
  }
  if (rem.length + 1 + r.length <= cols) {
    lines.push(rem + ' '.repeat(cols - rem.length - r.length) + r);
  } else {
    lines.push(rem);
    lines.push(' '.repeat(Math.max(0, cols - r.length)) + r);
  }
  return lines;
}

function wrapText(text: string, cols: number): string[] {
  const clean = toAscii(text).trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= cols) cur += ` ${w}`;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function whereLabel(o: Order): string {
  if (o.order_type === 'dine_in') return o.table_number ? `Table ${o.table_number}` : 'Dine-in';
  if (o.order_type === 'delivery') return `Delivery${o.delivery_address ? ` - ${o.delivery_address}` : ''}`;
  return 'Takeaway';
}

export function buildEscPosReceipt(
  o: Order,
  s: Settings,
  paperWidthMm: 58 | 80 = 58,
  feedLines = 4,
): Uint8Array {
  const cols = paperWidthMm === 80 ? 48 : 32;
  const dash = '-'.repeat(cols);
  const out: number[] = [];

  const pushBytes = (...b: number[]) => out.push(...b);
  const pushStr = (str: string) => {
    const clean = toAscii(str);
    for (let i = 0; i < clean.length; i++) out.push(clean.charCodeAt(i));
  };
  const pushLine = (str = '') => {
    pushStr(str);
    out.push(0x0a);
  };

  pushBytes(0x1b, 0x40);
  pushBytes(0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01, 0x1d, 0x21, 0x11);
  pushLine((s.cafe_name || 'BREEN CAFE').toUpperCase());
  pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);
  if (s.cafe_tagline) wrapText(s.cafe_tagline, cols).forEach(pushLine);
  if (s.cafe_address) wrapText(s.cafe_address, cols).forEach(pushLine);
  if (s.cafe_phone) pushLine(`Tel: ${s.cafe_phone}`);

  pushBytes(0x1b, 0x61, 0x00);
  pushLine(dash);
  pushBytes(0x1b, 0x45, 0x01);
  pushLine(`Receipt: ${o.number}`);
  pushBytes(0x1b, 0x45, 0x00);
  pushLine(dateTimeOf(o.created_at));
  wrapText(`${TYPE_LABEL[o.order_type]} | ${whereLabel(o)}`, cols).forEach(pushLine);
  if (o.customer_name) pushLine(`Customer: ${o.customer_name}`);
  pushLine(`Served by: ${o.waiter_name || o.created_by_name}`);
  pushLine(dash);

  const items = o.items.filter((i) => i.quantity - i.refunded_qty > 0 || i.refunded_qty > 0);
  for (const i of items) {
    padRow(`${i.quantity}x ${i.name}`, ugx(i.unit_price * i.quantity), cols).forEach(pushLine);
    if (i.note) wrapText(`  Note: ${i.note}`, cols).forEach(pushLine);
    if (i.refunded_qty > 0) pushLine(`  (${i.refunded_qty} refunded)`);
  }
  pushLine(dash);

  padRow('Subtotal', ugx(o.subtotal), cols).forEach(pushLine);
  if (o.discount_amount > 0) {
    const label = `Discount${o.discount_type === 'percent' ? ` (${o.discount_value}%)` : ''}`;
    padRow(label, `-${ugx(o.discount_amount)}`, cols).forEach(pushLine);
  }
  if (o.delivery_fee > 0) {
    padRow('Delivery fee', ugx(o.delivery_fee), cols).forEach(pushLine);
  }
  pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  padRow('TOTAL', ugx(o.total), cols).forEach(pushLine);
  pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);

  if (o.payments.length > 0 || o.refunds.length > 0 || o.balance > 0) {
    pushLine(dash);
    for (const p of o.payments) {
      const lbl = `Paid ${METHOD_LABEL[p.method]}${p.reference ? ` (${p.reference})` : ''}`;
      padRow(lbl, ugx(p.amount), cols).forEach(pushLine);
    }
    for (const r of o.refunds) {
      padRow(`Refund ${METHOD_LABEL[r.method]}`, `-${ugx(r.amount)}`, cols).forEach(pushLine);
    }
    if (o.balance > 0) {
      pushBytes(0x1b, 0x45, 0x01);
      padRow('BALANCE DUE', ugx(o.balance), cols).forEach(pushLine);
      pushBytes(0x1b, 0x45, 0x00);
    }
  }

  pushLine(dash);
  pushBytes(0x1b, 0x61, 0x01);
  wrapText(s.receipt_footer || 'Thank you for visiting Breen Cafe!', cols).forEach(pushLine);
  pushBytes(0x1b, 0x61, 0x00);

  pushBytes(0x1b, 0x64, Math.max(2, Math.min(8, feedLines)));
  pushBytes(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(out);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function escPosToBase64(bytes: Uint8Array): string {
  let res = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    res += B64_CHARS[(triplet >> 18) & 63];
    res += B64_CHARS[(triplet >> 12) & 63];
    res += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 63] : '=';
    res += i + 2 < bytes.length ? B64_CHARS[triplet & 63] : '=';
  }
  return res;
}

export interface BluetoothPrintResult {
  ok: boolean;
  method: 'web-ble' | 'web-usb' | 'web-serial' | 'rawbt' | 'system' | 'none';
  message: string;
}

/**
 * Sends a formatted receipt to a Bluetooth or corded (USB / Serial / OS Driver) POS receipt printer:
 * - Web: uses WebUSB, Web Serial, Web Bluetooth, or clean OS-driver print view.
 * - Android: uses RawBT ESC/POS bridge (supports both Bluetooth & USB OTG) or Android Print Service.
 * - iOS: uses AirPrint / system print dialog.
 */
export async function printReceiptBluetooth(
  order: Order,
  settings: Settings,
  opts?: { throwOnUnpaired?: boolean },
): Promise<BluetoothPrintResult> {
  const cfg = await getBluetoothPrinterConfig();
  const escpos = buildEscPosReceipt(order, settings, cfg.paperWidthMm, cfg.feedLines);

  if (Platform.OS === 'web') {
    if (cfg.connectionType === 'system') {
      await exportPdf(receiptHtml(order, settings), `receipt-${order.number}.pdf`);
      return { ok: true, method: 'system', message: `Opened receipt ${order.number} for OS/USB printer.` };
    }

    if (cfg.connectionType === 'usb') {
      if (!activeUsbDevice || activeUsbEndpoint === null) {
        const msg = 'No USB printer connected. Connect your corded printer in Settings > Receipt printer.';
        if (opts?.throwOnUnpaired) throw new Error(msg);
        return { ok: false, method: 'none', message: msg };
      }
      await writeUsbBytes(activeUsbDevice, activeUsbEndpoint, escpos);
      return {
        ok: true,
        method: 'web-usb',
        message: `Sent receipt ${order.number} to ${activeUsbDevice.productName || 'USB printer'}.`,
      };
    }

    if (cfg.connectionType === 'serial') {
      if (!activeSerialPort) {
        const msg = 'No Serial/COM printer connected. Connect your corded printer in Settings > Receipt printer.';
        if (opts?.throwOnUnpaired) throw new Error(msg);
        return { ok: false, method: 'none', message: msg };
      }
      await writeSerialBytes(activeSerialPort, escpos);
      return {
        ok: true,
        method: 'web-serial',
        message: `Sent receipt ${order.number} to Serial POS printer.`,
      };
    }

    // Default: Web Bluetooth
    if (!activeWebDevice) {
      const msg = 'No Bluetooth printer connected. Pair your printer in Settings > Receipt printer.';
      if (opts?.throwOnUnpaired) throw new Error(msg);
      return { ok: false, method: 'none', message: msg };
    }
    if (!activeWebDevice.gatt?.connected || !activeWebChar) {
      activeWebChar = await resolveWritableCharacteristic(activeWebDevice);
    }
    await writeBleChunks(activeWebChar, escpos);
    return {
      ok: true,
      method: 'web-ble',
      message: `Sent receipt ${order.number} to ${activeWebDevice.name || 'Bluetooth printer'}.`,
    };
  }

  // Android: RawBT supports both Bluetooth AND corded USB OTG thermal printers
  if (Platform.OS === 'android' && cfg.androidMode === 'rawbt' && cfg.connectionType !== 'system') {
    const url = `rawbt:base64,${escPosToBase64(escpos)}`;
    const supported = await Linking.canOpenURL(url).catch(() => false);
    if (supported) {
      await Linking.openURL(url);
      return {
        ok: true,
        method: 'rawbt',
        message: `Sent receipt ${order.number} to POS thermal printer.`,
      };
    }
  }

  const widthPx = cfg.paperWidthMm === 80 ? 302 : 219;
  await Print.printAsync({ html: receiptHtml(order, settings), width: widthPx });
  return {
    ok: true,
    method: 'system',
    message: `Opened print dialog for receipt ${order.number}.`,
  };
}

export const printReceiptToPosPrinter = printReceiptBluetooth;

export async function printTestBluetoothReceipt(settings: Settings): Promise<BluetoothPrintResult> {
  const sample: Order = {
    id: 0,
    number: 'BC-TEST-001',
    order_type: 'takeaway',
    status: 'completed',
    payment_status: 'paid',
    table_number: '',
    customer_name: 'Test Customer',
    customer_phone: '',
    delivery_address: '',
    delivery_fee: 0,
    note: '',
    subtotal: 12000,
    discount_type: null,
    discount_value: 0,
    discount_amount: 0,
    discount_reason: '',
    total: 12000,
    paid: 12000,
    refunded: 0,
    balance: 0,
    created_by: 'test',
    created_by_name: 'POS Staff',
    waiter_id: null,
    waiter_name: 'POS Staff',
    created_at: new Date().toISOString(),
    ready_at: null,
    completed_at: null,
    prep_seconds: null,
    ready_ack: 0,
    location_id: 1,
    started_at: null,
    wait_seconds: null,
    items: [
      { id: 1, order_id: 0, menu_item_id: 1, name: 'Cappuccino', quantity: 2, unit_price: 6000, unit_cost: 0, note: '', refunded_qty: 0 },
    ],
    payments: [{ id: 1, method: 'cash', amount: 12000, reference: '', created_at: new Date().toISOString(), created_by_name: 'POS Staff' }],
    refunds: [],
  };
  return printReceiptBluetooth(sample, settings, { throwOnUnpaired: true });
}
