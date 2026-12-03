import React, { useCallback, useMemo, useState } from 'react';
import { Text } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/context/Auth';
import { useFinanceAccess } from '@/context/FinanceAccess';
import { fin } from '@/lib/financeApi';
import type { VatReport } from '@/lib/financeTypes';
import { PRESET_LABEL, RangePreset, parseVatRate, rangeFor } from '@/lib/financeUi';
import { ugx } from '@/lib/money';
import { C } from '@/lib/theme';
import { Btn, Card, Chip, DateField, ErrorBanner, Field, KV, Row, Screen, SectionTitle, SuccessBanner, Title } from '@/components/ui';

const PRESETS: RangePreset[] = ['month', 'prev_month', 'quarter', 'year', 'custom'];

/** VAT collected on sales minus VAT paid on supplier invoices, for any period and branch. */
export default function VatReportScreen() {
  const { locations } = useAuth(); const { me } = useFinanceAccess();
  const [preset, setPreset] = useState<RangePreset>('month');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [branch, setBranch] = useState<number | null>(null);
  const [data, setData] = useState<VatReport | null>(null);
  const [err, setErr] = useState<string | null>(null); const [loading, setLoading] = useState(false);
  const range = useMemo(() => rangeFor(preset, new Date(), custom), [preset, custom]);
  const myBranches = useMemo(() => locations.filter((l) => me?.is_ceo || me?.branches.includes(l.id)), [locations, me]);

  const load = useCallback(() => {
    if (!range) { setData(null); return; }
    setLoading(true); setErr(null);
    fin.vatReport(range.from, range.to, branch).then(setData).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, [range, branch]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  // the rate is a finance policy: only the owner changes it
  const [rateText, setRateText] = useState(''); const [saving, setSaving] = useState(false); const [saved, setSaved] = useState<string | null>(null);
  const saveRate = async () => {
    const clean = parseVatRate(rateText);
    if (clean === null) { setErr('Enter a rate between 0 and 99.99, for example 18.'); return; }
    setSaving(true); setErr(null); setSaved(null);
    try { await fin.setSetting('vat_rate_pct', clean); setSaved(`VAT rate set to ${clean}%.`); setRateText(''); load(); }
    catch (e) { setErr((e as Error).message); } finally { setSaving(false); }
  };

  const payable = data ? data.net_vat_payable : 0;
  return (
    <Screen scroll>
      <Title sub="Output VAT on sales less input VAT on supplier invoices" right={loading ? <Text style={{ color: C.soft }}>Updating…</Text> : undefined}>VAT report</Title>
      <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>{PRESETS.map((p) => <Chip key={p} label={PRESET_LABEL[p]} active={preset === p} onPress={() => setPreset(p)} />)}</Row>
      {preset === 'custom' && (
        <Row style={{ gap: 10, marginBottom: 10 }}>
          <DateField label="From" value={custom.from} onChangeText={(v) => setCustom({ ...custom, from: v })} style={{ flex: 1 }} />
          <DateField label="To" value={custom.to} onChangeText={(v) => setCustom({ ...custom, to: v })} style={{ flex: 1 }} />
        </Row>
      )}
      {myBranches.length > 1 && <Row style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}><Chip label="All branches" active={branch === null} onPress={() => setBranch(null)} />{myBranches.map((l) => <Chip key={l.id} label={l.name} active={branch === l.id} onPress={() => setBranch(l.id)} />)}</Row>}
      {err && <ErrorBanner text={err} onRetry={load} />}
      {data && (
        <Card>
          <Text style={{ color: C.soft, marginBottom: 8 }}>{data.from} to {data.to} · VAT rate {data.vat_rate_pct}%</Text>
          <KV k="Gross sales (VAT included)" v={ugx(data.gross_sales)} />
          <KV k="Output VAT (collected)" v={ugx(data.output_vat)} />
          <KV k="Input VAT (paid to suppliers)" v={ugx(data.input_vat)} />
          <KV k={payable >= 0 ? 'VAT payable' : 'VAT refundable'} v={ugx(Math.abs(payable))} bold color={payable >= 0 ? C.bad : C.good} />
        </Card>
      )}

      {me?.is_ceo && (
        <Card style={{ marginTop: 14 }}>
          <SectionTitle>VAT rate</SectionTitle>
          <Text style={{ color: C.soft, marginBottom: 10 }}>
            Current rate: {data ? `${data.vat_rate_pct}%` : '…'}. This report applies the current rate to every period, so after a change, reports for earlier periods are recalculated at the new rate. Supplier invoices keep the VAT amount recorded when they were entered.
          </Text>
          {saved && <SuccessBanner text={saved} />}
          <Field label="New rate (%)" value={rateText} onChangeText={setRateText} keyboardType="decimal-pad" placeholder="18" />
          <Btn small label="Save rate" loading={saving} disabled={!rateText.trim()} onPress={saveRate} />
        </Card>
      )}
    </Screen>
  );
}
