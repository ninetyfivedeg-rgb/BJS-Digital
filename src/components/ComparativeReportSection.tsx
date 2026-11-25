import React, { useMemo, useState, useEffect } from 'react';
import { Printer, Pencil, Check, RotateCcw, CheckCircle2, AlertCircle, X, BookOpen } from 'lucide-react';
import {
  BusinessUnitTransaction,
  CashFlowRecord,
  CooperativeSummary,
  KOPERASI_OFFICIALS,
  Loan,
  LoanRepayment,
  SavingsTransaction,
  SimpanPinjamCashMutation,
} from '../types';
import {
  ComparativeAccountKey,
  ComparativeOverridesByYear,
  computeComparativeStatements,
  getKasIndukBreakdownForYear,
} from '../services/reportService';
import { printHtmlContent } from '../utils/printHelper';
import { formatDateIndo, formatRupiah } from '../utils/formatters';

const STORAGE_KEY_COMPARATIVE_OVERRIDES = 'bjs_laporan_comparative_v1';

interface ComparativeReportSectionProps {
  summary: CooperativeSummary;
  savings: SavingsTransaction[];
  loans: Loan[];
  repayments: LoanRepayment[];
  cashFlow: CashFlowRecord[];
  businessTransactions: BusinessUnitTransaction[];
  spCashMutations: SimpanPinjamCashMutation[];
  canEdit: boolean;
  onOpenBukuKas?: () => void;
}

type StatementTab = 'neraca' | 'laba_rugi';

interface RowConfig {
  label: string;
  key: ComparativeAccountKey;
  autoHint?: string;
}

function formatAccounting(value: number): string {
  const rounded = Math.round(Number(value) || 0);
  if (rounded === 0) return '-';
  const formatted = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0,
  }).format(Math.abs(rounded));
  return rounded < 0 ? `(${formatted})` : formatted;
}

function loadStoredOverrides(): ComparativeOverridesByYear {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(STORAGE_KEY_COMPARATIVE_OVERRIDES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export const ComparativeReportSection: React.FC<ComparativeReportSectionProps> = ({
  summary,
  savings,
  loans,
  repayments,
  cashFlow,
  businessTransactions,
  spCashMutations,
  canEdit,
  onOpenBukuKas,
}) => {
  const defaultYear = Math.max(2026, new Date().getFullYear());
  const availableYears = useMemo(() => {
    const base = [2025, 2026, 2027];
    if (!base.includes(defaultYear)) base.push(defaultYear);
    return Array.from(new Set(base)).sort((a, b) => a - b);
  }, [defaultYear]);

  const [selectedYear, setSelectedYear] = useState<number>(defaultYear);
  const [activeStatement, setActiveStatement] = useState<StatementTab>('neraca');
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [kasIndukDetailYear, setKasIndukDetailYear] = useState<number | null>(null);
  const [overridesByYear, setOverridesByYear] = useState<ComparativeOverridesByYear>(() =>
    loadStoredOverrides()
  );

  const kasIndukBreakdown = useMemo(() => {
    if (kasIndukDetailYear === null) return null;
    return getKasIndukBreakdownForYear(kasIndukDetailYear, cashFlow, repayments);
  }, [kasIndukDetailYear, cashFlow, repayments]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_COMPARATIVE_OVERRIDES, JSON.stringify(overridesByYear));
    } catch {
      // Ignore storage quota issues
    }
  }, [overridesByYear]);

  const statements = useMemo(
    () =>
      computeComparativeStatements({
        year: selectedYear,
        savings,
        loans,
        repayments,
        cashFlow,
        businessTransactions,
        spCashMutations,
        summary,
        overridesByYear,
      }),
    [
      selectedYear,
      savings,
      loans,
      repayments,
      cashFlow,
      businessTransactions,
      spCashMutations,
      summary,
      overridesByYear,
    ]
  );

  const { year, prevYear, neraca, labaRugi } = statements;

  const handleOverrideChange = (targetYear: number, key: ComparativeAccountKey, rawValue: string) => {
    const cleaned = rawValue.replace(/[^\d-]/g, '');
    if (cleaned === '' || cleaned === '-') {
      setOverridesByYear((prev) => ({
        ...prev,
        [targetYear]: {
          ...(prev[targetYear] || {}),
          [key]: 0,
        },
      }));
      return;
    }
    const parsed = parseInt(cleaned, 10);
    if (isNaN(parsed)) return;
    setOverridesByYear((prev) => ({
      ...prev,
      [targetYear]: {
        ...(prev[targetYear] || {}),
        [key]: parsed,
      },
    }));
  };

  const handleClearSingleOverride = (targetYear: number, key: ComparativeAccountKey) => {
    setOverridesByYear((prev) => {
      const yearMap = { ...(prev[targetYear] || {}) };
      delete yearMap[key];
      return {
        ...prev,
        [targetYear]: yearMap,
      };
    });
  };

  const handleResetSelectedYears = () => {
    setOverridesByYear((prev) => {
      const next = { ...prev };
      delete next[year];
      delete next[prevYear];
      return next;
    });
  };

  const isOverridden = (targetYear: number, key: ComparativeAccountKey): boolean =>
    overridesByYear[targetYear]?.[key] !== undefined;

  const hasAnyOverride =
    Object.keys(overridesByYear[year] || {}).length > 0 ||
    Object.keys(overridesByYear[prevYear] || {}).length > 0;

  // Nama unit usaha diseragamkan sesuai 5 unit aktif Koperasi BJS
  const kasRows: RowConfig[] = [
    { label: 'Kas Induk', key: 'kasInduk', autoHint: 'Link Mutasi Kas' },
    { label: 'Kas Isi Ulang APAR', key: 'kasRefilApar', autoHint: 'Link Unit Usaha' },
    { label: 'Kas Penjualan Alat Kebakaran', key: 'kasPenjualanApar', autoHint: 'Link Unit Usaha' },
    { label: 'Kas Penjualan Sembako', key: 'kasSembako', autoHint: 'Link Unit Usaha' },
    { label: 'Kas Simpan Pinjam', key: 'kasSimpanPinjam', autoHint: 'Link Mutasi SP' },
    { label: 'Kas Penjualan Atribut', key: 'kasAtribut', autoHint: 'Link Unit Usaha' },
  ];

  const piutangRows: RowConfig[] = [
    { label: 'Piutang Isi Ulang APAR', key: 'piutangRefilApar' },
    { label: 'Piutang Penjualan Alat Kebakaran', key: 'piutangPenjualanApar' },
    { label: 'Piutang Penjualan Sembako', key: 'piutangSembako' },
    { label: 'Piutang Simpan Pinjam', key: 'piutangSimpanPinjam', autoHint: 'Link Pinjaman Aktif' },
    { label: 'Piutang Penjualan Atribut', key: 'piutangAtribut' },
  ];

  const persediaanRows: RowConfig[] = [
    { label: 'Persediaan Isi Ulang APAR', key: 'persediaanRefilApar' },
    { label: 'Persediaan Penjualan Alat Kebakaran', key: 'persediaanPenjualanApar' },
    { label: 'Persediaan Penjualan Sembako', key: 'persediaanSembako' },
    { label: 'Persediaan Simpan Pinjam', key: 'persediaanSimpanPinjam' },
    { label: 'Persediaan Penjualan Atribut', key: 'persediaanAtribut' },
  ];

  const peralatanRows: RowConfig[] = [
    { label: 'Peralatan dan Perlengkapan Isi Ulang APAR', key: 'peralatanRefilApar' },
    { label: 'Peralatan dan Perlengkapan Penjualan Alat Kebakaran', key: 'peralatanPenjualanApar' },
    { label: 'Peralatan dan Perlengkapan Penjualan Sembako', key: 'peralatanSembako' },
    { label: 'Peralatan dan Perlengkapan Simpan Pinjam', key: 'peralatanSimpanPinjam' },
    { label: 'Peralatan dan Perlengkapan Penjualan Atribut', key: 'peralatanAtribut' },
    { label: 'Inventaris (Laptop)', key: 'inventarisLaptop' },
  ];

  const kewajibanRows: RowConfig[] = [
    { label: 'Utang Usaha', key: 'utangUsaha' },
    { label: 'Simpanan Sukarela / Berjangka Modal Kerja', key: 'simpananSukarelaModalKerja', autoHint: 'Link Simpanan' },
    { label: 'Simpanan Sukarela Usaha Simpan Pinjam', key: 'simpananSukarelaSimpanPinjam' },
    { label: 'Utang Modal Kerja Penjualan Alat Kebakaran, Isi Ulang APAR & Atribut', key: 'utangModalKerjaUnit' },
  ];

  const ekuitasRows: RowConfig[] = [
    { label: 'Simpanan Wajib', key: 'simpananWajib', autoHint: 'Link Simpanan' },
    { label: 'Simpanan Pokok', key: 'simpananPokok', autoHint: 'Link Simpanan' },
    {
      label: year === 2025 ? 'Laba Rugi Usaha 2023' : `Laba Ditahan s/d ${year - 2}`,
      key: 'labaPeriodeSebelumnya',
    },
    { label: `Laba Rugi Usaha ${year - 1}`, key: 'labaTahunSebelumnya', autoHint: 'Link Laba Rugi' },
    {
      label: year === 2025 ? 'Pembagian Laba 2023-2024' : `Pembagian Laba ${year - 1} (RAT ${year})`,
      key: 'pembagianLabaRat',
    },
    { label: 'Laba Ditahan', key: 'labaDitahan' },
    { label: `Laba Rugi Usaha ${year}`, key: 'labaTahunBerjalan', autoHint: 'Link Laba Rugi' },
  ];

  const pendapatanRows: RowConfig[] = [
    { label: 'Pendapatan Isi Ulang APAR', key: 'pendapatanRefilApar', autoHint: 'Link Unit Usaha' },
    { label: 'Pendapatan Penjualan Alat Kebakaran', key: 'pendapatanPenjualanApar', autoHint: 'Link Unit Usaha' },
    { label: 'Pendapatan Penjualan Sembako', key: 'pendapatanSembako', autoHint: 'Link Unit Usaha' },
    { label: 'Pendapatan Simpan Pinjam', key: 'pendapatanSimpanPinjam', autoHint: 'Link Jasa SP' },
    { label: 'Pendapatan Penjualan Atribut', key: 'pendapatanAtribut', autoHint: 'Link Unit Usaha' },
  ];

  const biayaUsahaRows: RowConfig[] = [
    { label: 'Biaya Isi Ulang APAR', key: 'biayaRefilApar', autoHint: 'Link Unit Usaha' },
    { label: 'Biaya Penjualan Alat Kebakaran', key: 'biayaPenjualanApar', autoHint: 'Link Unit Usaha' },
    { label: 'Biaya Penjualan Sembako', key: 'biayaSembako', autoHint: 'Link Unit Usaha' },
    { label: 'Biaya Simpan Pinjam', key: 'biayaSimpanPinjam', autoHint: 'Link Mutasi SP' },
    { label: 'Biaya Penjualan Atribut', key: 'biayaAtribut', autoHint: 'Link Unit Usaha' },
  ];

  const renderEditableCell = (
    targetYear: number,
    key: ComparativeAccountKey,
    value: number,
    emphasize = false
  ) => {
    const manual = isOverridden(targetYear, key);
    if (!isEditing) {
      return (
        <span
          className={`font-mono tabular-nums text-xs ${
            emphasize ? 'font-bold text-slate-900' : 'text-slate-800'
          } ${manual ? 'underline decoration-dotted decoration-blue-400 underline-offset-4' : ''}`}
          title={manual ? 'Nilai disesuaikan manual' : undefined}
        >
          {formatAccounting(value)}
        </span>
      );
    }

    return (
      <div className="inline-flex items-center justify-end gap-1 w-full">
        <input
          type="text"
          inputMode="numeric"
          value={value === 0 && !manual ? '' : String(value)}
          placeholder="0"
          onChange={(e) => handleOverrideChange(targetYear, key, e.target.value)}
          className={`w-28 px-2 py-1 text-right font-mono tabular-nums text-xs rounded border focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${
            manual
              ? 'border-blue-400 bg-blue-50/40 text-slate-900 font-semibold'
              : 'border-slate-200 bg-white text-slate-800'
          }`}
        />
        {manual && (
          <button
            type="button"
            onClick={() => handleClearSingleOverride(targetYear, key)}
            title="Kembalikan ke hitungan otomatis"
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  const renderNeracaRows = (
    rows: RowConfig[],
    curObj: Record<string, any>,
    prevObj: Record<string, any>
  ) =>
    rows.map((row) => {
      const canInspectKasCur = !isEditing && row.key === 'kasInduk' && year >= 2026;
      const canInspectKasPrev = !isEditing && row.key === 'kasInduk' && prevYear >= 2026;
      return (
        <tr key={row.key} className="hover:bg-slate-50/70 transition-colors">
          <td className="py-1.5 pr-3 text-xs text-slate-700">
            <span>{row.label}</span>
            {canInspectKasCur && (
              <button
                type="button"
                onClick={() => setKasIndukDetailYear(year)}
                className="ml-2 text-[10px] font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2 cursor-pointer"
                title={`Lihat rincian sumber angka Kas Induk ${year}`}
              >
                Rincian
              </button>
            )}
            {isEditing && row.autoHint && (
              <span className="ml-2 text-[10px] text-slate-400">&middot; {row.autoHint}</span>
            )}
          </td>
          <td className="py-1.5 px-2 text-right w-32 sm:w-36 whitespace-nowrap">
            {canInspectKasCur ? (
              <button
                type="button"
                onClick={() => setKasIndukDetailYear(year)}
                className="font-mono tabular-nums text-xs text-slate-900 hover:text-blue-800 underline decoration-dotted decoration-slate-400 underline-offset-4 cursor-pointer"
                title={`Klik untuk lihat rincian transaksi Kas Induk ${year}`}
              >
                {formatAccounting(Number(curObj[row.key]) || 0)}
              </button>
            ) : (
              renderEditableCell(year, row.key, Number(curObj[row.key]) || 0, row.key === 'labaTahunBerjalan')
            )}
          </td>
          <td className="py-1.5 pl-2 text-right w-32 sm:w-36 whitespace-nowrap">
            {canInspectKasPrev ? (
              <button
                type="button"
                onClick={() => setKasIndukDetailYear(prevYear)}
                className="font-mono tabular-nums text-xs text-slate-900 hover:text-blue-800 underline decoration-dotted decoration-slate-400 underline-offset-4 cursor-pointer"
                title={`Klik untuk lihat rincian transaksi Kas Induk ${prevYear}`}
              >
                {formatAccounting(Number(prevObj[row.key]) || 0)}
              </button>
            ) : (
              renderEditableCell(prevYear, row.key, Number(prevObj[row.key]) || 0)
            )}
          </td>
        </tr>
      );
    });

  const renderPrintRow = (label: string, vCur: number, vPrev: number, bold = false, shaded = false) => `
    <tr style="${shaded ? 'background: #e2e8f0; font-weight: 700;' : bold ? 'font-weight: 700;' : ''}">
      <td style="padding: 3px 6px 3px ${bold ? '4px' : '10px'}; ${bold ? 'border-top: 1px solid #94a3b8;' : ''}">${label}</td>
      <td style="padding: 3px 6px; text-align: right; font-family: monospace; ${bold ? 'border-top: 1px solid #94a3b8;' : ''}">${formatAccounting(vCur)}</td>
      <td style="padding: 3px 6px; text-align: right; font-family: monospace; ${bold ? 'border-top: 1px solid #94a3b8;' : ''}">${formatAccounting(vPrev)}</td>
    </tr>
  `;

  const handlePrintPdf = () => {
    const signatureHtml = `
      <div style="margin-top: 28px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; text-align: center; font-size: 11px;">
        <div>
          <p style="margin: 0; font-weight: bold;">Ketua Koperasi,</p>
          <div style="height: 44px;"></div>
          <span style="font-weight: bold; text-decoration: underline;">${KOPERASI_OFFICIALS.ketua}</span>
        </div>
        <div>
          <p style="margin: 0; font-weight: bold;">Sekretaris,</p>
          <div style="height: 44px;"></div>
          <span style="font-weight: bold; text-decoration: underline;">${KOPERASI_OFFICIALS.sekretaris}</span>
        </div>
        <div>
          <p style="margin: 0; font-weight: bold;">Bendahara,</p>
          <div style="height: 44px;"></div>
          <span style="font-weight: bold; text-decoration: underline;">${KOPERASI_OFFICIALS.bendahara}</span>
        </div>
      </div>
    `;

    if (activeStatement === 'neraca') {
      const html = `
        <div style="text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 14px;">
          <div style="font-size: 15px; font-weight: 800; color: #0f172a;">KOPERASI BRAMA JAYA SEJAHTERA</div>
          <div style="font-size: 14px; font-weight: 700; margin-top: 2px;">NERACA</div>
          <div style="font-size: 12px; font-weight: 600; color: #334155;">Per 31 Desember ${year} Komparatif 31 Desember ${prevYear}</div>
        </div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 18px; font-size: 10.5px;">
          <div>
            <table style="width: 100%; border-collapse: collapse;">
              <thead>
                <tr style="border-bottom: 1.5px solid #0f172a;">
                  <th style="text-align: left; padding: 4px;">ASET</th>
                  <th style="text-align: right; padding: 4px; width: 92px;">${year}</th>
                  <th style="text-align: right; padding: 4px; width: 92px;">${prevYear}</th>
                </tr>
              </thead>
              <tbody>
                ${kasRows.map((r) => renderPrintRow(r.label, Number((neraca.current as any)[r.key]), Number((neraca.previous as any)[r.key]))).join('')}
                ${renderPrintRow('Total Kas', neraca.current.totalKas, neraca.previous.totalKas, true)}
                <tr><td colspan="3" style="height: 8px;"></td></tr>
                ${piutangRows.map((r) => renderPrintRow(r.label, Number((neraca.current as any)[r.key]), Number((neraca.previous as any)[r.key]))).join('')}
                ${renderPrintRow('Total Piutang', neraca.current.totalPiutang, neraca.previous.totalPiutang, true)}
                <tr><td colspan="3" style="height: 8px;"></td></tr>
                ${persediaanRows.map((r) => renderPrintRow(r.label, Number((neraca.current as any)[r.key]), Number((neraca.previous as any)[r.key]))).join('')}
                ${renderPrintRow('Total Persediaan', neraca.current.totalPersediaan, neraca.previous.totalPersediaan, true)}
                <tr><td colspan="3" style="height: 8px;"></td></tr>
                ${peralatanRows.map((r) => renderPrintRow(r.label, Number((neraca.current as any)[r.key]), Number((neraca.previous as any)[r.key]))).join('')}
                ${renderPrintRow('Total Peralatan dan Perlengkapan', neraca.current.totalPeralatan, neraca.previous.totalPeralatan, true)}
                <tr><td colspan="3" style="height: 10px;"></td></tr>
                ${renderPrintRow('TOTAL AKTIVA', neraca.current.totalAktiva, neraca.previous.totalAktiva, true, true)}
              </tbody>
            </table>
          </div>
          <div>
            <table style="width: 100%; border-collapse: collapse;">
              <thead>
                <tr style="border-bottom: 1.5px solid #0f172a;">
                  <th style="text-align: left; padding: 4px;">KEWAJIBAN DAN EKUITAS</th>
                  <th style="text-align: right; padding: 4px; width: 92px;">${year}</th>
                  <th style="text-align: right; padding: 4px; width: 92px;">${prevYear}</th>
                </tr>
              </thead>
              <tbody>
                <tr><td colspan="3" style="padding: 4px; font-weight: 700;">KEWAJIBAN</td></tr>
                ${kewajibanRows.map((r) => renderPrintRow(r.label, Number((neraca.current as any)[r.key]), Number((neraca.previous as any)[r.key]))).join('')}
                ${renderPrintRow('Total Kewajiban', neraca.current.totalKewajiban, neraca.previous.totalKewajiban, true)}
                <tr><td colspan="3" style="height: 10px;"></td></tr>
                <tr><td colspan="3" style="padding: 4px; font-weight: 700;">EKUITAS</td></tr>
                ${ekuitasRows.map((r) => renderPrintRow(r.label, Number((neraca.current as any)[r.key]), Number((neraca.previous as any)[r.key]))).join('')}
                ${renderPrintRow('Total Ekuitas', neraca.current.totalEkuitas, neraca.previous.totalEkuitas, true)}
                <tr><td colspan="3" style="height: 10px;"></td></tr>
                ${renderPrintRow('TOTAL KEWAJIBAN DAN EKUITAS', neraca.current.totalKewajibanDanEkuitas, neraca.previous.totalKewajibanDanEkuitas, true, true)}
              </tbody>
            </table>
          </div>
        </div>
        ${signatureHtml}
      `;
      printHtmlContent(html, `Neraca-Komparatif-${year}-${prevYear}-BJS`);
      return;
    }

    const lrHtml = `
      <div style="text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 16px;">
        <div style="font-size: 15px; font-weight: 800; color: #0f172a;">KOPERASI BRAMA JAYA SEJAHTERA</div>
        <div style="font-size: 14px; font-weight: 700; margin-top: 2px;">LABA RUGI</div>
        <div style="font-size: 12px; font-weight: 600; color: #334155;">Per 31 Desember ${year} Komparatif 31 Desember ${prevYear}</div>
      </div>
      <table style="width: 100%; max-width: 680px; margin: 0 auto; border-collapse: collapse; font-size: 11.5px;">
        <thead>
          <tr style="border-bottom: 1.5px solid #0f172a;">
            <th style="text-align: left; padding: 6px;">URAIAN</th>
            <th style="text-align: right; padding: 6px; width: 120px;">${year}</th>
            <th style="text-align: right; padding: 6px; width: 120px;">${prevYear}</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="3" style="padding: 8px 6px 4px; font-weight: 700;">PENDAPATAN</td></tr>
          ${pendapatanRows.map((r) => renderPrintRow(r.label, Number((labaRugi.current as any)[r.key]), Number((labaRugi.previous as any)[r.key]))).join('')}
          ${renderPrintRow('Total Pendapatan Usaha', labaRugi.current.totalPendapatan, labaRugi.previous.totalPendapatan, true)}
          <tr><td colspan="3" style="height: 10px;"></td></tr>
          <tr><td colspan="3" style="padding: 6px 6px 4px; font-weight: 700;">HPP DAN BIAYA USAHA</td></tr>
          ${biayaUsahaRows.map((r) => renderPrintRow(r.label, Number((labaRugi.current as any)[r.key]), Number((labaRugi.previous as any)[r.key]))).join('')}
          ${renderPrintRow('Total Biaya Usaha', labaRugi.current.totalBiayaUsaha, labaRugi.previous.totalBiayaUsaha, true)}
          <tr><td colspan="3" style="height: 10px;"></td></tr>
          ${renderPrintRow('Laba Kotor', labaRugi.current.labaKotor, labaRugi.previous.labaKotor, true)}
          ${renderPrintRow('Biaya Di Luar Usaha', labaRugi.current.biayaDiLuarUsaha, labaRugi.previous.biayaDiLuarUsaha)}
          <tr><td colspan="3" style="height: 8px;"></td></tr>
          ${renderPrintRow('LABA BERSIH', labaRugi.current.labaBersih, labaRugi.previous.labaBersih, true, true)}
        </tbody>
      </table>
      ${signatureHtml}
    `;
    printHtmlContent(lrHtml, `Laba-Rugi-Komparatif-${year}-${prevYear}-BJS`);
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      {/* Toolbar */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveStatement('neraca')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeStatement === 'neraca'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Neraca Komparatif
            </button>
            <button
              type="button"
              onClick={() => setActiveStatement('laba_rugi')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeStatement === 'laba_rugi'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Laba Rugi Komparatif
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600">
            <label htmlFor="tahun-buku-select" className="font-medium text-slate-500 whitespace-nowrap">
              Tahun Buku:
            </label>
            <select
              id="tahun-buku-select"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y} (Komparatif {y - 1})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setIsEditing((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                  isEditing
                    ? 'bg-blue-950 text-white border-blue-950 hover:bg-blue-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {isEditing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                <span>{isEditing ? 'Selesai Edit' : 'Edit Angka'}</span>
              </button>

              {hasAnyOverride && (
                <button
                  type="button"
                  onClick={handleResetSelectedYears}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition cursor-pointer whitespace-nowrap shrink-0"
                  title="Hapus penyesuaian manual dan kembalikan semua nilai ke data transaksi"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset ke Data Transaksi</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak {activeStatement === 'neraca' ? 'Neraca' : 'Laba Rugi'} PDF</span>
          </button>
        </div>
      </div>

      {/* Report Header Title matching Official Cooperative Format */}
      <div className="px-6 py-4 bg-slate-50/70 border-b border-slate-200 text-center">
        <h3 className="text-sm font-bold tracking-wide text-slate-900 uppercase">
          KOPERASI BRAMA JAYA SEJAHTERA
        </h3>
        <div className="text-base font-extrabold text-slate-900 mt-0.5">
          {activeStatement === 'neraca' ? 'NERACA' : 'LABA RUGI'}
        </div>
        <p className="text-xs font-medium text-slate-600 mt-0.5">
          Per 31 Desember {year} Komparatif 31 Desember {prevYear}
        </p>
      </div>

      {activeStatement === 'neraca' ? (
        <div className="p-5 sm:p-6 space-y-5">
          {/* Two-Column Comparative Neraca */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 items-start">
            {/* LEFT SIDE: ASET */}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b-2 border-slate-900 text-xs font-bold text-slate-900">
                    <th className="py-2 pr-3 text-left">ASET</th>
                    <th className="py-2 px-2 text-right font-mono tabular-nums w-32 sm:w-36">{year}</th>
                    <th className="py-2 pl-2 text-right font-mono tabular-nums w-32 sm:w-36">{prevYear}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {/* Kas */}
                  {renderNeracaRows(kasRows, neraca.current, neraca.previous)}
                  <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                    <td className="py-2 pr-3">Total Kas</td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalKas)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalKas)}
                    </td>
                  </tr>

                  <tr>
                    <td colSpan={3} className="h-3" />
                  </tr>

                  {/* Piutang */}
                  {renderNeracaRows(piutangRows, neraca.current, neraca.previous)}
                  <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                    <td className="py-2 pr-3">Total Piutang</td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalPiutang)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalPiutang)}
                    </td>
                  </tr>

                  <tr>
                    <td colSpan={3} className="h-3" />
                  </tr>

                  {/* Persediaan */}
                  {renderNeracaRows(persediaanRows, neraca.current, neraca.previous)}
                  <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                    <td className="py-2 pr-3">Total Persediaan</td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalPersediaan)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalPersediaan)}
                    </td>
                  </tr>

                  <tr>
                    <td colSpan={3} className="h-3" />
                  </tr>

                  {/* Peralatan dan Perlengkapan */}
                  {renderNeracaRows(peralatanRows, neraca.current, neraca.previous)}
                  <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                    <td className="py-2 pr-3">Total Peralatan dan Perlengkapan</td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalPeralatan)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalPeralatan)}
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3} className="h-3" />
                  </tr>
                  <tr className="bg-slate-200/80 border-y-2 border-slate-900 font-bold text-xs text-slate-900">
                    <td className="py-2.5 px-2">TOTAL AKTIVA</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalAktiva)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalAktiva)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* RIGHT SIDE: KEWAJIBAN DAN EKUITAS */}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b-2 border-slate-900 text-xs font-bold text-slate-900">
                    <th className="py-2 pr-3 text-left">KEWAJIBAN DAN EKUITAS</th>
                    <th className="py-2 px-2 text-right font-mono tabular-nums w-32 sm:w-36">{year}</th>
                    <th className="py-2 pl-2 text-right font-mono tabular-nums w-32 sm:w-36">{prevYear}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td colSpan={3} className="pt-2 pb-1 text-xs font-bold text-slate-900">
                      KEWAJIBAN
                    </td>
                  </tr>
                  {renderNeracaRows(kewajibanRows, neraca.current, neraca.previous)}
                  <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                    <td className="py-2 pr-3">Total Kewajiban</td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalKewajiban)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalKewajiban)}
                    </td>
                  </tr>

                  <tr>
                    <td colSpan={3} className="h-4" />
                  </tr>

                  <tr>
                    <td colSpan={3} className="pt-2 pb-1 text-xs font-bold text-slate-900">
                      EKUITAS
                    </td>
                  </tr>
                  {renderNeracaRows(ekuitasRows, neraca.current, neraca.previous)}
                  <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                    <td className="py-2 pr-3">Total Ekuitas</td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalEkuitas)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalEkuitas)}
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3} className="h-3" />
                  </tr>
                  <tr className="bg-slate-200/80 border-y-2 border-slate-900 font-bold text-xs text-slate-900">
                    <td className="py-2.5 px-2">TOTAL KEWAJIBAN DAN EKUITAS</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.current.totalKewajibanDanEkuitas)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {formatAccounting(neraca.previous.totalKewajibanDanEkuitas)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Balance Verification Bar */}
          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <div className="inline-flex items-center gap-1.5">
                {neraca.current.isBalanced ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                )}
                <span className="font-semibold text-slate-800">
                  Neraca {year}:{' '}
                  {neraca.current.isBalanced
                    ? 'Seimbang (Selisih 0)'
                    : `Selisih Rp ${formatAccounting(neraca.current.selisih)}`}
                </span>
              </div>
              <span className="text-slate-300 hidden sm:inline">|</span>
              <div className="inline-flex items-center gap-1.5">
                {neraca.previous.isBalanced ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                )}
                <span className="font-semibold text-slate-800">
                  Neraca {prevYear}:{' '}
                  {neraca.previous.isBalanced
                    ? 'Seimbang (Selisih 0)'
                    : `Selisih Rp ${formatAccounting(neraca.previous.selisih)}`}
                </span>
              </div>
            </div>
            <div className="text-[11px] text-slate-500">
              {year >= 2026
                ? `Kolom ${year} murni membaca transaksi mulai tahun 2026 di aplikasi (Simpanan, Pinjaman, Mutasi Kas, Unit Usaha)${
                    prevYear === 2025 ? ', sedangkan kolom 2025 berisi data resmi laporan RAT 2025' : ''
                  }.`
                : 'Data terhubung ke Laporan Unit Usaha, Simpan Pinjam, Simpanan & Mutasi Kas.'}
            </div>
          </div>
        </div>
      ) : (
        /* LABA RUGI KOMPARATIF */
        <div className="p-5 sm:p-6">
          <div className="max-w-3xl mx-auto overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 text-xs font-bold text-slate-900">
                  <th className="py-2 pr-3 text-left">URAIAN</th>
                  <th className="py-2 px-2 text-right font-mono tabular-nums w-36">{year}</th>
                  <th className="py-2 pl-2 text-right font-mono tabular-nums w-36">{prevYear}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td colSpan={3} className="pt-3 pb-1 text-xs font-bold text-slate-900">
                    PENDAPATAN
                  </td>
                </tr>
                {renderNeracaRows(pendapatanRows, labaRugi.current, labaRugi.previous)}
                <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                  <td className="py-2 pr-3">Total Pendapatan Usaha</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.current.totalPendapatan)}
                  </td>
                  <td className="py-2 pl-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.previous.totalPendapatan)}
                  </td>
                </tr>

                <tr>
                  <td colSpan={3} className="h-4" />
                </tr>

                <tr>
                  <td colSpan={3} className="pt-2 pb-1 text-xs font-bold text-slate-900">
                    HPP DAN BIAYA USAHA
                  </td>
                </tr>
                {renderNeracaRows(biayaUsahaRows, labaRugi.current, labaRugi.previous)}
                <tr className="border-t border-slate-300 bg-slate-50/70 font-bold text-xs text-slate-900">
                  <td className="py-2 pr-3">Total Biaya Usaha</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.current.totalBiayaUsaha)}
                  </td>
                  <td className="py-2 pl-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.previous.totalBiayaUsaha)}
                  </td>
                </tr>

                <tr>
                  <td colSpan={3} className="h-3" />
                </tr>

                <tr className="border-t border-slate-200 font-bold text-xs text-slate-900">
                  <td className="py-2 pr-3">Laba Kotor</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.current.labaKotor)}
                  </td>
                  <td className="py-2 pl-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.previous.labaKotor)}
                  </td>
                </tr>

                <tr className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-2 pr-3 text-xs text-slate-700">Biaya Di Luar Usaha</td>
                  <td className="py-2 px-2 text-right whitespace-nowrap">
                    {renderEditableCell(year, 'biayaDiLuarUsaha', labaRugi.current.biayaDiLuarUsaha)}
                  </td>
                  <td className="py-2 pl-2 text-right whitespace-nowrap">
                    {renderEditableCell(prevYear, 'biayaDiLuarUsaha', labaRugi.previous.biayaDiLuarUsaha)}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="h-3" />
                </tr>
                <tr className="bg-slate-200/80 border-y-2 border-slate-900 font-bold text-xs text-slate-900">
                  <td className="py-2.5 px-2">LABA BERSIH</td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.current.labaBersih)}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                    {formatAccounting(labaRugi.previous.labaBersih)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
      {/* Modal Rincian Sumber Angka Kas Induk */}
      {kasIndukDetailYear !== null && kasIndukBreakdown && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-y-auto">
          <div className="relative w-full max-w-3xl rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden my-6">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Rincian Pembentuk Kas Induk s/d 31 Desember {kasIndukDetailYear}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Hanya menjumlahkan mutasi Kas Fisik &amp; Kas Bank di Buku Mutasi Kas (tidak termasuk Kas Unit SP &amp; Biaya Admin 1%).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setKasIndukDetailYear(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {isOverridden(kasIndukDetailYear, 'kasInduk') && (
                <div className="px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900">
                  Nilai Kas Induk {kasIndukDetailYear} di Neraca sedang menggunakan penyesuaian manual ({formatRupiah(overridesByYear[kasIndukDetailYear]?.kasInduk || 0)}). Di bawah ini adalah rincian hitungan otomatis dari database.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Total Kas Masuk</div>
                  <div className="font-mono tabular-nums font-bold text-emerald-700 text-sm mt-0.5">
                    +{formatRupiah(kasIndukBreakdown.totalMasuk)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Total Kas Keluar</div>
                  <div className="font-mono tabular-nums font-bold text-rose-700 text-sm mt-0.5">
                    -{formatRupiah(kasIndukBreakdown.totalKeluar)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Saldo Akhir Kas Induk</div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 text-sm mt-0.5">
                    {formatRupiah(kasIndukBreakdown.total)}
                  </div>
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Tanggal &amp; Ref</th>
                      <th className="px-3 py-2">Uraian</th>
                      <th className="px-3 py-2">Akun / Kategori</th>
                      <th className="px-3 py-2 text-right">Nominal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {kasIndukBreakdown.items.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                          Belum ada transaksi Kas Induk s/d {kasIndukDetailYear}.
                        </td>
                      </tr>
                    ) : (
                      kasIndukBreakdown.items.map((item) => (
                        <tr key={`${item.source}-${item.id}`} className="hover:bg-slate-50">
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="font-medium text-slate-800">{formatDateIndo(item.date)}</div>
                            <div className="font-mono text-[10px] text-slate-400">{item.referenceId}</div>
                          </td>
                          <td className="px-3 py-2 text-slate-700">{item.description}</td>
                          <td className="px-3 py-2 whitespace-nowrap text-[11px] text-slate-500">
                            {item.accountLabel} &middot; {item.category.replace(/_/g, ' ')}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              item.type === 'masuk' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {item.type === 'masuk' ? '+' : '-'}
                            {formatRupiah(item.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                <span className="text-[11px] text-slate-500">
                  {kasIndukBreakdown.items.length} baris transaksi tercatat
                </span>
                <div className="flex items-center gap-2">
                  {onOpenBukuKas && (
                    <button
                      type="button"
                      onClick={() => {
                        setKasIndukDetailYear(null);
                        onOpenBukuKas();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-950 hover:bg-blue-900 text-white text-xs font-semibold transition cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Kelola di Buku Mutasi Kas</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setKasIndukDetailYear(null)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
