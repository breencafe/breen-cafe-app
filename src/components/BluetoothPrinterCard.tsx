import React, { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/Auth';
import {
  BluetoothPrinterConfig,
  DEFAULT_BT_CONFIG,
  PrinterConnectionType,
  connectWebBluetoothPrinter,
  connectWebSerialPrinter,
  connectWebUsbPrinter,
  disconnectWebBluetoothPrinter,
  getBluetoothPrinterConfig,
  getConnectedWebPrinterName,
  isWebBluetoothSupported,
  isWebSerialSupported,
  isWebUsbSupported,
  printTestBluetoothReceipt,
  saveBluetoothPrinterConfig,
} from '@/lib/bluetoothPrinter';
import { C } from '@/lib/theme';
import { Badge, Btn, Card, Chip, Row, SectionTitle } from './ui';

const BT_ELIGIBLE_ROLES = ['owner', 'manager', 'cashier', 'waiter'];
const CONN_OPTIONS: { value: PrinterConnectionType; label: string }[] = [
  { value: 'bluetooth', label: 'Bluetooth' },
  { value: 'usb', label: 'USB Cable' },
  { value: 'serial', label: 'Serial / COM' },
  { value: 'system', label: 'OS / Driver Print' },
];
const BAUD_RATES: Array<9600 | 19200 | 38400 | 115200> = [9600, 19200, 38400, 115200];

/** Device-level POS thermal receipt printer settings (Bluetooth, corded USB, Serial, or OS driver). */
export function BluetoothPrinterCard() {
  const { user, settings } = useAuth();
  const [cfg, setCfg] = useState<BluetoothPrinterConfig>(DEFAULT_BT_CONFIG);
  const [connectedName, setConnectedName] = useState<string | null>(getConnectedWebPrinterName());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void getBluetoothPrinterConfig().then(setCfg);
  }, []);

  if (!user || !BT_ELIGIBLE_ROLES.includes(user.role)) return null;

  const update = async (patch: Partial<BluetoothPrinterConfig>) => {
    const next = await saveBluetoothPrinterConfig(patch);
    setCfg(next);
  };

  const connectWeb = async () => {
    setBusy(true);
    setNote(null);
    try {
      let name = '';
      if (cfg.connectionType === 'usb') {
        name = await connectWebUsbPrinter();
      } else if (cfg.connectionType === 'serial') {
        name = await connectWebSerialPrinter(cfg.serialBaudRate);
      } else {
        name = await connectWebBluetoothPrinter();
      }
      setConnectedName(name);
      setCfg((prev) => ({ ...prev, enabled: true, printerName: name }));
      setNote({ ok: true, text: `Connected to ${name}.` });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const disconnectWeb = async () => {
    await disconnectWebBluetoothPrinter();
    setConnectedName(null);
    setNote({ ok: true, text: 'Receipt printer disconnected.' });
  };

  const testPrint = async () => {
    setBusy(true);
    setNote(null);
    try {
      const res = await printTestBluetoothReceipt(settings);
      setNote({ ok: res.ok, text: res.message });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const webSupported =
    cfg.connectionType === 'usb'
      ? isWebUsbSupported()
      : cfg.connectionType === 'serial'
      ? isWebSerialSupported()
      : cfg.connectionType === 'bluetooth'
      ? isWebBluetoothSupported()
      : true;

  const connectLabel =
    cfg.connectionType === 'usb'
      ? 'Connect USB printer'
      : cfg.connectionType === 'serial'
      ? 'Connect Serial printer'
      : 'Pair Bluetooth printer';

  return (
    <Card>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <Row style={{ alignItems: 'center', gap: 10 }}>
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              backgroundColor: cfg.enabled ? C.goodSoft : C.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name={cfg.connectionType === 'bluetooth' ? 'bluetooth' : 'print'} size={20} color={cfg.enabled ? C.good : C.brand} />
          </View>
          <View>
            <SectionTitle>POS receipt printer (Bluetooth &amp; USB)</SectionTitle>
          </View>
        </Row>
        {connectedName && <Badge label={connectedName} fg={C.good} bg={C.goodSoft} />}
      </Row>

      <Text style={{ color: C.soft, fontSize: 12, marginBottom: 12 }}>
        Automatically send formatted 58mm or 80mm receipts to a Bluetooth or corded USB/Serial POS printer when an order succeeds.
      </Text>

      <Row style={{ flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <Chip
          label={cfg.enabled ? 'Auto receipt printing: On' : 'Auto receipt printing: Off'}
          active={cfg.enabled}
          onPress={() => void update({ enabled: !cfg.enabled })}
        />
        {cfg.enabled && (
          <Chip
            label={cfg.autoPrintOnOrder ? 'Auto-print on order: On' : 'Auto-print on order: Off'}
            active={cfg.autoPrintOnOrder}
            onPress={() => void update({ autoPrintOnOrder: !cfg.autoPrintOnOrder })}
          />
        )}
      </Row>

      {cfg.enabled && (
        <View style={{ gap: 10, marginTop: 4 }}>
          <View>
            <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginBottom: 6 }}>CONNECTION TYPE</Text>
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {CONN_OPTIONS.map((opt) => (
                <Chip
                  key={opt.value}
                  label={opt.label}
                  active={cfg.connectionType === opt.value}
                  onPress={() => void update({ connectionType: opt.value })}
                />
              ))}
            </Row>
          </View>

          <View>
            <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginBottom: 6 }}>PAPER WIDTH</Text>
            <Row style={{ gap: 8 }}>
              <Chip label="58mm (32 cols)" active={cfg.paperWidthMm === 58} onPress={() => void update({ paperWidthMm: 58 })} />
              <Chip label="80mm (48 cols)" active={cfg.paperWidthMm === 80} onPress={() => void update({ paperWidthMm: 80 })} />
            </Row>
          </View>

          {Platform.OS === 'web' && cfg.connectionType === 'serial' && (
            <View>
              <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginBottom: 6 }}>SERIAL BAUD RATE</Text>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                {BAUD_RATES.map((b) => (
                  <Chip
                    key={b}
                    label={String(b)}
                    active={cfg.serialBaudRate === b}
                    onPress={() => void update({ serialBaudRate: b })}
                  />
                ))}
              </Row>
            </View>
          )}

          {Platform.OS === 'android' && cfg.connectionType !== 'system' && (
            <View>
              <Text style={{ fontSize: 12, fontWeight: '700', color: C.soft, marginBottom: 6 }}>ANDROID PRINT METHOD</Text>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Chip
                  label="RawBT / ESC-POS (BT & USB OTG)"
                  active={cfg.androidMode === 'rawbt'}
                  onPress={() => void update({ androidMode: 'rawbt' })}
                />
                <Chip
                  label="Android Print Service"
                  active={cfg.androidMode === 'system'}
                  onPress={() => void update({ androidMode: 'system' })}
                />
              </Row>
            </View>
          )}

          {cfg.connectionType === 'system' && (
            <Text style={{ color: C.soft, fontSize: 12 }}>
              Uses your device&apos;s installed USB, LAN, or Wi-Fi printer driver (Windows, macOS, Linux, or Android Print Service).
            </Text>
          )}

          <Row style={{ flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
            {Platform.OS === 'web' && cfg.connectionType !== 'system' && webSupported && (
              connectedName ? (
                <Btn small kind="ghost" icon="close-circle-outline" label="Disconnect printer" onPress={() => void disconnectWeb()} />
              ) : (
                <Btn small kind="accent" icon={cfg.connectionType === 'bluetooth' ? 'bluetooth-outline' : 'hardware-chip-outline'} label={connectLabel} loading={busy} onPress={() => void connectWeb()} />
              )
            )}
            <Btn small kind="ghost" icon="print-outline" label="Print test receipt" loading={busy} onPress={() => void testPrint()} />
          </Row>

          {Platform.OS === 'web' && cfg.connectionType !== 'system' && !webSupported && (
            <Text style={{ color: C.warn, fontSize: 12 }}>
              Direct {cfg.connectionType.toUpperCase()} printing requires Chrome or Edge over HTTPS/localhost. You can also select &quot;OS / Driver Print&quot; to use your computer&apos;s installed USB printer driver.
            </Text>
          )}
        </View>
      )}

      {note && (
        <Text style={{ color: note.ok ? C.good : C.bad, fontSize: 12, marginTop: 10, fontWeight: '600' }}>
          {note.text}
        </Text>
      )}
    </Card>
  );
}
