import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Coins,
  Scale,
  Printer,
  Download,
  Calendar,
  TrendingUp,
  CheckCircle2,
  FileSpreadsheet,
  Users,
  Search,
  Receipt,
  Plus,
  Trash2,
  Lock,
  FileText,
  PieChart,
  Calculator,
  X,
  Eye,
  Info,
} from 'lucide-react';
import {
  Member,
  SavingsTransaction,
  Loan,
  LoanRepayment,
  BusinessUnitReport,
  BusinessUnitTransaction,
  UserRole,
  AuthUser,
  CooperativeSummary,
} from '../types';
import { formatRupiah, terbilangRupiah } from '../utils/formatters';
import { calculateBusinessUnitReports } from '../utils/storage';
import {
  calculateMemberShuBreakdown,
  MemberShuFormulaRow,
  OFFICIAL_SHU_DIST_PERCENTAGES,
  OFFICIAL_MEMBER_SHU_PORTIONS,
} from '../services/shuService';
import {
  exportMembersShuPdf,
  exportShuSummaryPdf,
  exportSingleMemberShuPdf,
} from '../utils/shuPdfExport';
import { isAnggotaUser, isSuperAdmin } from '../utils/permissions';

interface ShuViewProps {
  members: Member[];
  savings: SavingsTransaction[];
  loans: Loan[];
  repayments: LoanRepayment[];
  businessTransactions?: BusinessUnitTransaction[];
  businessReports?: BusinessUnitReport[];
  totalBusinessProfit?: number;
  userRole?: UserRole;
  currentUser?: AuthUser | null;
  summary?: CooperativeSummary;
  isFromSupabase?: boolean;
}

interface UnitUsahaInput {
  id: string;
  key: 'refill_apar' | 'penjualan_apar' | 'sembako' | 'simpan_pinjam' | 'atribut';
  name: string;
  laba: number;
  perputaranModal: number;
}

interface CostItemInput {
  id: string;
  uraian: string;
  nominal: number;
  qty: number;
  counted: boolean;
  group: 'rat' | 'lainnya';
  autoKind?: 'thr' | 'pajak';
  manualOverride?: boolean;
}

interface ShuDistRule {
  id: string;
  uraian: string;
  persentase: number;
  isAnggota?: boolean;
}

interface PersistedShuYearState {
  operationalRatePct: number;
  taxRatePct: number;
  unitItems: UnitUsahaInput[];
  costItems: CostItemInput[];
  distRules: ShuDistRule[];
  porsiUsaha: number;
  porsiSimpanan: number;
  porsiPinjaman: number;
}

const STORAGE_PREFIX = 'bjs_shu_state_v3_';

const DEFAULT_DIST_RULES: ShuDistRule[] = [
  { id: 'd1', uraian: 'Anggota', persentase: OFFICIAL_SHU_DIST_PERCENTAGES.anggota, isAnggota: true },
  { id: 'd2', uraian: 'Cadangan Modal', persentase: OFFICIAL_SHU_DIST_PERCENTAGES.cadanganModal },
  { id: 'd3', uraian: 'Pengurus', persentase: OFFICIAL_SHU_DIST_PERCENTAGES.pengurus },
  { id: 'd4', uraian: 'Pengawas', persentase: OFFICIAL_SHU_DIST_PERCENTAGES.pengawas },
  { id: 'd5', uraian: 'Sosial', persentase: OFFICIAL_SHU_DIST_PERCENTAGES.sosial },
  { id: 'd6', uraian: 'Pendidikan', persentase: OFFICIAL_SHU_DIST_PERCENTAGES.pendidikan },
  { id: 'd7', uraian: 'Pembangunan Daerah Kerja', persentase: OFFICIAL_SHU_DIST_PERCENTAGES.pembangunanKerja },
];

const DEFAULT_RAT_ITEMS = [
  { id: 'r1', uraian: 'Narasumber', nominal: 250000, qty: 4 },
  { id: 'r2', uraian: 'Uang Kebersihan', nominal: 100000, qty: 1 },
  { id: 'r3', uraian: 'Uang Duduk', nominal: 25000, qty: 50 },
  { id: 'r4', uraian: 'Konsumsi (Nasi Box + Snack)', nominal: 35000, qty: 50 },
  { id: 'r5', uraian: 'Banner', nominal: 100000, qty: 1 },
  { id: 'r6', uraian: 'Cetak Laporan', nominal: 10000, qty: 15 },
  { id: 'r7', uraian: 'Amplop', nominal: 20000, qty: 1 },
  { id: 'r8', uraian: 'Uang Pembinaan', nominal: 750000, qty: 2 },
  { id: 'r9', uraian: 'Tas Parcel', nominal: 25000, qty: 2 },
  { id: 'r10', uraian: 'Pembawa Acara', nominal: 100000, qty: 1 },
  { id: 'r11', uraian: 'Pra-RAT', nominal: 200000, qty: 1 },
  { id: 'r12', uraian: 'Doorprize', nominal: 50000, qty: 40 },
  { id: 'r13', uraian: 'Lain-lain', nominal: 50000, qty: 40 },
];

function getTxYear(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const match = String(dateStr).trim().match(/^(\d{4})/);
  if (match) return parseInt(match[1], 10);
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getFullYear();
}

function normalizeZero(val: number): number {
  const num = Number(val) || 0;
  return Object.is(num, -0) || num === 0 ? 0 : num;
}

function formatIdNumber(val: number, zeroAsDash = false): string {
  const rounded = normalizeZero(Math.round(Number(val) || 0));
  if (zeroAsDash && rounded === 0) return '-';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(rounded);
}

function formatIdPercent(val: number, decimals = 1): string {
  return `${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(normalizeZero(Number(val) || 0))}%`;
}

function formatIdTarif(val: number, decimals = 4): string {
  const num = normalizeZero(Number(val) || 0);
  if (num >= 100) {
    return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(num));
  }
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

interface ThousandInputProps {
  value: number;
  onChange: (val: number) => void;
  className?: string;
  placeholder?: string;
}

const ThousandInput: React.FC<ThousandInputProps> = ({
  value,
  onChange,
  className = '',
  placeholder = '0',
}) => {
  const numeric = Math.max(0, Math.round(Number(value) || 0));
  const formatted =
    numeric === 0 && placeholder !== '0'
      ? ''
      : new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(numeric);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const digits = e.target.value.replace(/\D/g, '');
    onChange(digits === '' ? 0 : parseInt(digits, 10));
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      value={formatted}
      placeholder={placeholder}
      onChange={handleChange}
      className={className}
    />
  );
};

function buildDefaultCostItems(eligibleCount: number): CostItemInput[] {
  const rat: CostItemInput[] = DEFAULT_RAT_ITEMS.map((item) => ({
    ...item,
    counted: true,
    group: 'rat',
  }));
  const lainnya: CostItemInput[] = [
    {
      id: 'l1',
      uraian: 'Tunjangan Hari Raya (THR)',
      nominal: 100000,
      qty: Math.max(1, eligibleCount),
      counted: true,
      group: 'lainnya',
      autoKind: 'thr',
      manualOverride: false,
    },
    {
      id: 'l2',
      uraian: 'Pajak (0,5%)',
      nominal: 0,
      qty: 1,
      counted: true,
      group: 'lainnya',
      autoKind: 'pajak',
      manualOverride: false,
    },
  ];
  return [...rat, ...lainnya];
}

function buildExcel2025Preset(eligibleCount: number): PersistedShuYearState {
  return {
    operationalRatePct: 2.5,
    taxRatePct: 0.5,
    unitItems: [
      { id: 'u1', key: 'refill_apar', name: 'Refill APAR', laba: 45425900, perputaranModal: 0 },
      { id: 'u2', key: 'penjualan_apar', name: 'Penjualan APAR', laba: 5875000, perputaranModal: 1375000 },
      { id: 'u3', key: 'sembako', name: 'Penjualan Sembako', laba: 3779750, perputaranModal: 0 },
      { id: 'u4', key: 'simpan_pinjam', name: 'Simpan Pinjam', laba: 49355100, perputaranModal: 0 },
      { id: 'u5', key: 'atribut', name: 'Atribut', laba: 0, perputaranModal: 0 },
    ],
    costItems: [
      ...DEFAULT_RAT_ITEMS.map((item) => ({ ...item, counted: true, group: 'rat' as const })),
      {
        id: 'l1',
        uraian: 'Tunjangan Hari Raya (THR)',
        nominal: 100000,
        qty: eligibleCount > 0 ? eligibleCount : 211,
        counted: true,
        group: 'lainnya',
        autoKind: 'thr',
        manualOverride: false,
      },
      {
        id: 'l2',
        uraian: 'Pajak',
        nominal: 451321,
        qty: 1,
        counted: true,
        group: 'lainnya',
        autoKind: 'pajak',
        manualOverride: false,
      },
    ],
    distRules: DEFAULT_DIST_RULES,
    porsiUsaha: 90,
    porsiSimpanan: 5,
    porsiPinjaman: 5,
  };
}

export const ShuView: React.FC<ShuViewProps> = ({
  members,
  savings,
  repayments,
  businessTransactions,
  businessReports = [],
  userRole = 'pengurus',
  currentUser,
}) => {
  const effectiveUser: AuthUser | null = currentUser || {
    id: '',
    username: '',
    name: '',
    role: userRole,
  };
  const isAnggota = isAnggotaUser(effectiveUser);
  const canEditShu = isSuperAdmin(effectiveUser);

  const [selectedYear, setSelectedYear] = useState<number>(2025);
  const [activeTab, setActiveTab] = useState<'hasil_usaha' | 'biaya_shu' | 'pembagian' | 'anggota'>('hasil_usaha');
  const [searchMember, setSearchMember] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<'semua' | 'aktif' | 'pasif'>('semua');
  const [selectedMemberRow, setSelectedMemberRow] = useState<MemberShuFormulaRow | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const hasSavedStateRef = useRef<boolean>(false);
  const autoHydratedYearRef = useRef<number | null>(null);

  // Add cost item form state
  const [showAddCostForm, setShowAddCostForm] = useState<boolean>(false);
  const [newCostGroup, setNewCostGroup] = useState<'rat' | 'lainnya'>('rat');
  const [newCostUraian, setNewCostUraian] = useState<string>('');
  const [newCostNominal, setNewCostNominal] = useState<string>('');
  const [newCostQty, setNewCostQty] = useState<string>('1');

  const eligibleMembersCount = useMemo(
    () => members.filter((m) => m.status !== 'keluar').length,
    [members]
  );

  // Compute live unit profits from Laporan Unit Usaha (filtered strictly by targetYear) & Simpan Pinjam repayments
  const getLinkedLabaByKey = useCallback(
    (targetYear: number): Record<UnitUsahaInput['key'], number> => {
      let refillApar = 0;
      let penjualanApar = 0;
      let sembako = 0;
      let atribut = 0;

      if (businessTransactions !== undefined) {
        const yearTx = businessTransactions.filter((t) => getTxYear(t.date) === targetYear);
        const calc = calculateBusinessUnitReports(yearTx);
        refillApar = Number(calc.profitByKey.apar_refill) || 0;
        penjualanApar = Number(calc.profitByKey.apar_sales) || 0;
        sembako = Number(calc.profitByKey.sembako) || 0;
        atribut = Number(calc.profitByKey.atribut) || 0;
      } else {
        const findProfit = (keys: string[], unitIds: string[]): number => {
          const found = businessReports.find(
            (r) => (r.key && keys.includes(r.key)) || unitIds.includes(r.unitId)
          );
          return found ? Number(found.netProfit) || 0 : 0;
        };
        refillApar = findProfit(['apar_refill'], ['apar']);
        penjualanApar = findProfit(['apar_sales'], ['alat_kebakaran']);
        sembako = findProfit(['sembako'], ['sembako']);
        atribut = findProfit(['atribut'], ['atribut']);
      }

      const spInterest = repayments
        .filter((r) => getTxYear(r.date) === targetYear)
        .reduce((acc, r) => acc + (Number(r.interestAmount) || 0), 0);

      return {
        refill_apar: refillApar,
        penjualan_apar: penjualanApar,
        sembako,
        simpan_pinjam: spInterest,
        atribut,
      };
    },
    [businessTransactions, businessReports, repayments]
  );

  const buildLiveUnitItems = useCallback(
    (targetYear: number): UnitUsahaInput[] => {
      const labaMap = getLinkedLabaByKey(targetYear);
      return [
        {
          id: 'u1',
          key: 'refill_apar',
          name: 'Refill APAR',
          laba: labaMap.refill_apar,
          perputaranModal: 0,
        },
        {
          id: 'u2',
          key: 'penjualan_apar',
          name: 'Penjualan APAR',
          laba: labaMap.penjualan_apar,
          perputaranModal: 0,
        },
        {
          id: 'u3',
          key: 'sembako',
          name: 'Penjualan Sembako',
          laba: labaMap.sembako,
          perputaranModal: 0,
        },
        {
          id: 'u4',
          key: 'simpan_pinjam',
          name: 'Simpan Pinjam',
          laba: labaMap.simpan_pinjam,
          perputaranModal: 0,
        },
        {
          id: 'u5',
          key: 'atribut',
          name: 'Atribut',
          laba: labaMap.atribut,
          perputaranModal: 0,
        },
      ];
    },
    [getLinkedLabaByKey]
  );

  const loadStateForYear = useCallback(
    (year: number): { state: PersistedShuYearState; fromStorage: boolean } => {
      try {
        const raw = localStorage.getItem(`${STORAGE_PREFIX}${year}`);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedShuYearState>;
          if (Array.isArray(parsed.unitItems) && Array.isArray(parsed.costItems)) {
            const loadedDistRules =
              Array.isArray(parsed.distRules) && parsed.distRules.length > 0
                ? parsed.distRules.map((d) => ({
                    ...d,
                    persentase: Math.max(0, Number(d.persentase) || 0),
                  }))
                : DEFAULT_DIST_RULES;
            return {
              fromStorage: true,
              state: {
                operationalRatePct:
                  typeof parsed.operationalRatePct === 'number' ? parsed.operationalRatePct : 2.5,
                taxRatePct:
                  typeof parsed.taxRatePct === 'number' ? parsed.taxRatePct : 0.5,
                unitItems: parsed.unitItems,
                costItems: parsed.costItems.map((c) => ({ ...c, counted: true })),
                distRules: loadedDistRules,
                porsiUsaha: OFFICIAL_MEMBER_SHU_PORTIONS.jasaUsaha,
                porsiSimpanan: OFFICIAL_MEMBER_SHU_PORTIONS.jasaSimpanan,
                porsiPinjaman: OFFICIAL_MEMBER_SHU_PORTIONS.jasaPinjaman,
              },
            };
          }
        }
      } catch {
        // ignore invalid storage
      }
      return {
        fromStorage: false,
        state: {
          operationalRatePct: 2.5,
          taxRatePct: 0.5,
          unitItems: buildLiveUnitItems(year),
          costItems: buildDefaultCostItems(eligibleMembersCount),
          distRules: DEFAULT_DIST_RULES,
          porsiUsaha: OFFICIAL_MEMBER_SHU_PORTIONS.jasaUsaha,
          porsiSimpanan: OFFICIAL_MEMBER_SHU_PORTIONS.jasaSimpanan,
          porsiPinjaman: OFFICIAL_MEMBER_SHU_PORTIONS.jasaPinjaman,
        },
      };
    },
    [buildLiveUnitItems, eligibleMembersCount]
  );

  const [shuState, setShuState] = useState<PersistedShuYearState>(() => {
    const loaded = loadStateForYear(selectedYear);
    hasSavedStateRef.current = loaded.fromStorage;
    return loaded.state;
  });

  // Switch year -> reload persisted state for that year
  useEffect(() => {
    const loaded = loadStateForYear(selectedYear);
    hasSavedStateRef.current = loaded.fromStorage;
    autoHydratedYearRef.current = null;
    setShuState(loaded.state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedYear]);

  // If no saved state exists yet for this year, hydrate unitItems once when live Supabase data arrives
  useEffect(() => {
    if (hasSavedStateRef.current) return;
    if (autoHydratedYearRef.current === selectedYear) return;
    const liveItems = buildLiveUnitItems(selectedYear);
    const hasLiveProfit = liveItems.some((u) => u.laba > 0);
    if (hasLiveProfit) {
      autoHydratedYearRef.current = selectedYear;
      setShuState((prev) => ({ ...prev, unitItems: liveItems }));
    }
  }, [selectedYear, buildLiveUnitItems]);

  // Persist changes per year (only manual inputs & year settings)
  useEffect(() => {
    try {
      const hasAnyValue =
        shuState.unitItems.some((u) => u.laba > 0 || u.perputaranModal > 0) ||
        hasSavedStateRef.current;
      if (hasAnyValue) {
        hasSavedStateRef.current = true;
        localStorage.setItem(`${STORAGE_PREFIX}${selectedYear}`, JSON.stringify(shuState));
      }
    } catch {
      // ignore storage quota error
    }
  }, [shuState, selectedYear]);

  // ===== SECTION I: HASIL USAHA (LABA OTOMATIS LINK LAPORAN UNIT USAHA & SIMPAN PINJAM) =====
  const linkedLabaByKey = useMemo(
    () => getLinkedLabaByKey(selectedYear),
    [getLinkedLabaByKey, selectedYear]
  );
  const rateDecimal = Math.max(0, Number(shuState.operationalRatePct) || 0) / 100;
  const unitCalculated = useMemo(() => {
    return shuState.unitItems.map((u) => {
      const laba = Math.max(0, Number(linkedLabaByKey[u.key]) || 0);
      const modal = Math.max(0, Number(u.perputaranModal) || 0);
      const sisa = laba - modal;
      const biayaOpsExact = sisa * rateDecimal;
      const hasilUsahaExact = sisa - biayaOpsExact;
      return {
        ...u,
        laba,
        perputaranModal: modal,
        sisa,
        biayaOpsExact,
        hasilUsahaExact,
        biayaOps: Math.round(biayaOpsExact),
        hasilUsaha: Math.round(hasilUsahaExact),
      };
    });
  }, [shuState.unitItems, linkedLabaByKey, rateDecimal]);

  const totalLaba = unitCalculated.reduce((s, u) => s + u.laba, 0);
  const totalModal = unitCalculated.reduce((s, u) => s + u.perputaranModal, 0);
  const totalBiayaOpsExact = unitCalculated.reduce((s, u) => s + u.biayaOpsExact, 0);
  const totalHasilUsahaExact = unitCalculated.reduce((s, u) => s + u.hasilUsahaExact, 0);
  const totalBiayaOps = Math.round(totalBiayaOpsExact);
  const totalHasilUsaha = Math.round(totalHasilUsahaExact);

  const simpanPinjamUnit = unitCalculated.find((u) => u.key === 'simpan_pinjam');
  const labaSimpanPinjam = simpanPinjamUnit ? simpanPinjamUnit.laba : 0;

  // ===== SECTION II: BIAYA DAN SHU =====
  const taxRatePct = Math.max(0, Math.min(100, Number(shuState.taxRatePct ?? 0.5) || 0));
  const ratItemsRaw = shuState.costItems.filter((c) => c.group === 'rat');
  const ratCalculated = ratItemsRaw.map((c) => ({
    ...c,
    counted: true,
    jumlah: (Number(c.nominal) || 0) * (Number(c.qty) || 0),
  }));
  const totalBiayaRat = ratCalculated.reduce((s, c) => s + c.jumlah, 0);

  // Tax formula: taxRatePct% × max(0, Total Hasil Usaha - Jumlah Biaya RAT)
  const autoTaxNominal = Math.round(
    Math.max(0, totalHasilUsahaExact - totalBiayaRat) * (taxRatePct / 100)
  );

  const otherItemsRaw = shuState.costItems.filter((c) => c.group === 'lainnya');
  const otherCalculated = otherItemsRaw.map((c) => {
    let effectiveNominal = Number(c.nominal) || 0;
    let effectiveQty = Number(c.qty) || 0;
    let effectiveUraian = c.uraian;
    let note = '';

    if (c.autoKind === 'pajak') {
      effectiveNominal = autoTaxNominal;
      effectiveQty = 1;
      effectiveUraian = `Pajak (${formatIdPercent(taxRatePct)})`;
      note = `Rumus ${formatIdPercent(taxRatePct)}`;
    } else if (c.autoKind === 'thr' && !c.manualOverride && eligibleMembersCount > 0) {
      effectiveQty = eligibleMembersCount;
      note = 'Auto jml anggota';
    }

    const jumlah = effectiveNominal * effectiveQty;
    return {
      ...c,
      counted: true,
      effectiveUraian,
      effectiveNominal,
      effectiveQty,
      jumlah,
      note,
    };
  });

  const totalBiayaLainnya = otherCalculated.reduce((s, c) => s + c.jumlah, 0);
  const totalBiayaAll = totalBiayaRat + totalBiayaLainnya;

  const shuDibagikanRaw = totalHasilUsaha - totalBiayaAll;
  const shuDibagikan = Math.max(0, shuDibagikanRaw);

  // ===== SECTION III: PEMBAGIAN SHU (DINAMIS DARI SHU DIBAGIKAN & PERSENTASE) =====
  const activeDistRules =
    shuState.distRules && shuState.distRules.length > 0 ? shuState.distRules : DEFAULT_DIST_RULES;
  const distCalculated = useMemo(() => {
    return activeDistRules.map((d) => ({
      ...d,
      nominal: Math.round(shuDibagikan * ((Number(d.persentase) || 0) / 100)),
    }));
  }, [activeDistRules, shuDibagikan]);

  const totalDistPct = activeDistRules.reduce((s, d) => s + (Number(d.persentase) || 0), 0);
  const totalDistNominal = distCalculated.reduce((s, d) => s + d.nominal, 0);

  const anggotaRule = distCalculated.find((d) => d.isAnggota);
  const anggotaPct = anggotaRule ? Number(anggotaRule.persentase) || 0 : OFFICIAL_SHU_DIST_PERCENTAGES.anggota;
  const shuUntukAnggota = anggotaRule ? anggotaRule.nominal : 0;

  // ===== SECTION IV: RINCIAN SHU PER ANGGOTA (100% FORMULA ENGINE) =====
  const formulaResult = useMemo(
    () =>
      calculateMemberShuBreakdown({
        members,
        savings,
        repayments,
        shuUntukAnggota,
        labaSimpanPinjam,
        ratYear: selectedYear,
        porsiUsaha: OFFICIAL_MEMBER_SHU_PORTIONS.jasaUsaha,
        porsiSimpanan: OFFICIAL_MEMBER_SHU_PORTIONS.jasaSimpanan,
        porsiPinjaman: OFFICIAL_MEMBER_SHU_PORTIONS.jasaPinjaman,
      }),
    [members, savings, repayments, shuUntukAnggota, labaSimpanPinjam, selectedYear]
  );

  const filteredRows = useMemo(() => {
    const q = searchMember.trim().toLowerCase();
    return formulaResult.rows.filter((row) => {
      const matchSearch =
        !q ||
        row.name.toLowerCase().includes(q) ||
        row.memberId.toLowerCase().includes(q) ||
        (row.job || '').toLowerCase().includes(q);
      const matchStatus = filterStatus === 'semua' ? true : row.status === filterStatus;
      return matchSearch && matchStatus;
    });
  }, [formulaResult.rows, searchMember, filterStatus]);

  // Handlers
  const updateOperationalRate = (val: number) => {
    setShuState((prev) => ({ ...prev, operationalRatePct: Math.max(0, Math.min(50, val)) }));
  };

  const updateTaxRate = (val: number) => {
    hasSavedStateRef.current = true;
    const safeVal = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
    setShuState((prev) => ({ ...prev, taxRatePct: safeVal }));
  };

  const updateDistPercentage = (id: string, val: number) => {
    hasSavedStateRef.current = true;
    const safeVal = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
    setShuState((prev) => ({
      ...prev,
      distRules: (prev.distRules && prev.distRules.length > 0
        ? prev.distRules
        : DEFAULT_DIST_RULES
      ).map((d) => (d.id === id ? { ...d, persentase: safeVal } : d)),
    }));
  };

  const handleResetDistRules = () => {
    hasSavedStateRef.current = true;
    setShuState((prev) => ({ ...prev, distRules: DEFAULT_DIST_RULES }));
  };

  const updateUnitItem = (id: string, field: 'laba' | 'perputaranModal', val: number) => {
    setShuState((prev) => ({
      ...prev,
      unitItems: prev.unitItems.map((u) =>
        u.id === id ? { ...u, [field]: Math.max(0, Number(val) || 0) } : u
      ),
    }));
  };

  const updateCostItem = (
    id: string,
    patch: Partial<Pick<CostItemInput, 'uraian' | 'nominal' | 'qty' | 'counted' | 'manualOverride'>>
  ) => {
    setShuState((prev) => ({
      ...prev,
      costItems: prev.costItems.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  const handleAddCostItem = (e: React.FormEvent) => {
    e.preventDefault();
    const uraian = newCostUraian.trim();
    if (!uraian) return;
    const item: CostItemInput = {
      id: `cost-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      uraian,
      nominal: Math.max(0, Number(newCostNominal) || 0),
      qty: Math.max(1, Math.round(Number(newCostQty) || 1)),
      counted: true,
      group: newCostGroup,
    };
    setShuState((prev) => ({ ...prev, costItems: [...prev.costItems, item] }));
    setNewCostUraian('');
    setNewCostNominal('');
    setNewCostQty('1');
    setShowAddCostForm(false);
  };

  const handleDeleteCostItem = (id: string) => {
    setShuState((prev) => ({
      ...prev,
      costItems: prev.costItems.filter((c) => c.id !== id),
    }));
  };

  const handleExportMembersPdf = async () => {
    setIsExportingPdf(true);
    try {
      const filterParts: string[] = [];
      if (filterStatus !== 'semua') filterParts.push(`Status: ${filterStatus.toUpperCase()}`);
      if (searchMember.trim()) filterParts.push(`Cari: "${searchMember.trim()}"`);

      await exportMembersShuPdf({
        year: selectedYear,
        formulaResult,
        filteredRows,
        filterLabel: filterParts.length > 0 ? filterParts.join(', ') : undefined,
        printedBy: currentUser?.name || currentUser?.username || 'Pengurus BJS',
        summaryChain: {
          totalHasilUsaha,
          totalBiayaAll,
          shuDibagikan,
          persentaseAnggota: anggotaPct,
        },
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportSummaryPdf = async () => {
    setIsExportingPdf(true);
    try {
      await exportShuSummaryPdf({
        year: selectedYear,
        operationalRatePct: shuState.operationalRatePct,
        unitRows: unitCalculated.map((u) => ({
          name: u.name,
          laba: u.laba,
          perputaranModal: u.perputaranModal,
          biayaOps: u.biayaOps,
          hasilUsaha: u.hasilUsaha,
        })),
        totalLaba,
        totalModal,
        totalBiayaOps,
        totalHasilUsaha,
        ratRows: ratCalculated.map((r) => ({
          uraian: r.uraian,
          nominal: r.nominal,
          qty: r.qty,
          counted: true,
          jumlah: r.jumlah,
        })),
        otherCostRows: otherCalculated.map((r) => ({
          uraian: r.effectiveUraian,
          nominal: r.effectiveNominal,
          qty: r.effectiveQty,
          counted: true,
          jumlah: r.jumlah,
          note: r.note,
        })),
        totalBiayaRat,
        totalBiayaAll,
        shuDibagikan,
        distRows: distCalculated.map((d) => ({
          uraian: d.uraian,
          persentase: d.persentase,
          nominal: d.nominal,
          highlight: Boolean(d.isAnggota || d.uraian.toLowerCase().includes('anggota')),
        })),
        printedBy: currentUser?.name || currentUser?.username || 'Pengurus BJS',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportSingleSlipPdf = async (row: MemberShuFormulaRow) => {
    setIsExportingPdf(true);
    try {
      await exportSingleMemberShuPdf({
        year: selectedYear,
        memberRow: row,
        formulaResult,
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'No',
      'No Register',
      'Nama Anggota',
      'Unit Kerja',
      'Status',
      `Simpanan Tahun ${selectedYear} (Rp)`,
      `Jasa Pinjaman ${selectedYear} (Rp)`,
      `Jasa Usaha ${OFFICIAL_MEMBER_SHU_PORTIONS.jasaUsaha}% (Rp)`,
      `Jasa Simpanan ${OFFICIAL_MEMBER_SHU_PORTIONS.jasaSimpanan}% (Rp)`,
      `Jasa Pinjaman ${OFFICIAL_MEMBER_SHU_PORTIONS.jasaPinjaman}% (Rp)`,
      'Total SHU Anggota (Rp)',
    ];

    const rows = filteredRows.map((m, idx) => [
      idx + 1,
      `"${m.memberId}"`,
      `"${m.name.replace(/"/g, '""')}"`,
      `"${(m.job || '').replace(/"/g, '""')}"`,
      `"${m.status.toUpperCase()}"`,
      m.totalSimpanan,
      m.jasaPinjamanBasis,
      m.jasaUsaha,
      m.jasaSimpanan,
      m.jasaPinjaman,
      m.totalShu,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,\uFEFF' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');

    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `Rincian_SHU_Anggota_BJS_${selectedYear}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ===== TAMPILAN KHUSUS ANGGOTA (SLIP PRIBADI + FORMULA TRANSPARAN) =====
  if (isAnggota) {
    const myMemberId = (currentUser?.memberId || currentUser?.username || '').trim();
    const myRow: MemberShuFormulaRow =
      formulaResult.rows.find((r) => r.memberId.toLowerCase() === myMemberId.toLowerCase()) || {
        memberId: myMemberId || '-',
        name: currentUser?.name || 'Anggota Koperasi',
        job: currentUser?.unitKerja || '-',
        status: 'aktif',
        totalSimpanan: 0,
        jasaPinjamanBasis: 0,
        jasaUsaha: 0,
        jasaSimpanan: 0,
        jasaPinjaman: 0,
        totalShu: 0,
        jasaUsahaExact: 0,
        jasaSimpananExact: 0,
        jasaPinjamanExact: 0,
        totalShuExact: 0,
      };

    return (
      <div className="space-y-6">
        <div className="bg-gradient-to-r from-blue-950 via-blue-900 to-red-950 rounded-2xl p-6 text-white shadow-md border border-blue-800/40 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-600 text-white mb-2">
              SHU PRIBADI ANGGOTA
            </span>
            <h2 className="text-xl font-black text-white">{myRow.name}</h2>
            <p className="text-xs text-blue-200 mt-1 font-mono">
              No. Reg: {myRow.memberId} &bull; {myRow.job} &bull; Tahun Buku {selectedYear}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-white/10 border border-white/20 rounded-xl px-3 py-1.5 text-xs">
              <Calendar className="w-3.5 h-3.5 text-blue-200 mr-1.5" />
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="bg-transparent text-white font-bold focus:outline-none cursor-pointer"
              >
                {[2024, 2025, 2026, 2027].map((y) => (
                  <option key={y} value={y} className="bg-slate-900 text-white">
                    Tahun Buku {y}
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={() => handleExportSingleSlipPdf(myRow)}
              disabled={isExportingPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-blue-950 font-bold text-xs shadow hover:bg-blue-50 transition cursor-pointer disabled:opacity-60"
            >
              <FileText className="w-4 h-4 text-blue-900" />
              <span>Unduh Slip SHU (PDF)</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-emerald-50/40 p-5 rounded-2xl border-2 border-emerald-500/30 shadow-xs">
            <span className="text-xs font-bold uppercase text-emerald-800">Total Hak SHU Saya</span>
            <div className="text-2xl font-black font-mono text-emerald-700 mt-2">
              {formatRupiah(myRow.totalShu)}
            </div>
          </div>
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs font-bold uppercase text-slate-500">
              Jasa Usaha ({formulaResult.porsiUsaha}%)
            </span>
            <div className="text-2xl font-black font-mono text-blue-950 mt-2">
              {formatRupiah(myRow.jasaUsaha)}
            </div>
          </div>
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs font-bold uppercase text-slate-500">
              Jasa Simpanan ({formulaResult.porsiSimpanan}%)
            </span>
            <div className="text-2xl font-black font-mono text-indigo-950 mt-2">
              {formatRupiah(myRow.jasaSimpanan)}
            </div>
          </div>
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs font-bold uppercase text-slate-500">
              Jasa Pinjaman ({formulaResult.porsiPinjaman}%)
            </span>
            <div className="text-2xl font-black font-mono text-slate-900 mt-2">
              {formatRupiah(myRow.jasaPinjaman)}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Calculator className="w-4 h-4 text-blue-900" />
            Rincian Formula Perhitungan SHU Anda
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="font-bold text-blue-950">Jasa Usaha ({formulaResult.porsiUsaha}%)</div>
              <div className="text-slate-600">
                Dana JU ÷ Jumlah Anggota ({formulaResult.jumlahAnggota} orang)
              </div>
              <div className="font-mono font-black text-slate-900 text-sm pt-1">
                {formatRupiah(myRow.jasaUsaha)}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="font-bold text-indigo-950">Jasa Simpanan ({formulaResult.porsiSimpanan}%)</div>
              <div className="text-slate-600">
                {formatRupiah(myRow.totalSimpanan)} × {formatIdTarif(formulaResult.tarifJasaSimpanan, 4)}
              </div>
              <div className="font-mono font-black text-slate-900 text-sm pt-1">
                {formatRupiah(myRow.jasaSimpanan)}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="font-bold text-slate-900">Jasa Pinjaman ({formulaResult.porsiPinjaman}%)</div>
              <div className="text-slate-600">
                {formatRupiah(myRow.jasaPinjamanBasis)} × {formatIdTarif(formulaResult.tarifJasaPinjaman, 4)}
              </div>
              <div className="font-mono font-black text-slate-900 text-sm pt-1">
                {formatRupiah(myRow.jasaPinjaman)}
              </div>
            </div>
          </div>
          <p className="text-xs italic text-slate-600 pt-1">
            Terbilang: &ldquo;{terbilangRupiah(myRow.totalShu)}&rdquo;
          </p>
        </div>
      </div>
    );
  }

  // ===== TAMPILAN PENGURUS / SUPER ADMIN =====
  const totalPorsiAnggota =
    OFFICIAL_MEMBER_SHU_PORTIONS.jasaUsaha +
    OFFICIAL_MEMBER_SHU_PORTIONS.jasaSimpanan +
    OFFICIAL_MEMBER_SHU_PORTIONS.jasaPinjaman;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-blue-950 via-blue-900 to-red-950 rounded-2xl p-6 text-white shadow-md border border-blue-800/40 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-600 text-white shadow-xs mb-1.5">
            SISA HASIL USAHA (SHU)
          </span>
          <h2 className="text-xl font-black tracking-tight text-white flex items-center gap-2">
            <Scale className="w-5 h-5 text-red-400" />
            Perhitungan &amp; Pembagian SHU Otomatis
          </h2>
          <p className="text-xs text-blue-200 mt-1">
            Laba pada <strong>I. Hasil Usaha</strong> terhubung otomatis dari Laporan Unit Usaha &amp; Jasa Simpan Pinjam Tahun Buku {selectedYear} — Bagian III &amp; IV dihitung otomatis dengan formula.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-white/10 backdrop-blur-xs border border-white/20 rounded-xl px-3 py-1.5 text-xs">
            <Calendar className="w-3.5 h-3.5 text-blue-200 mr-1.5" />
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="bg-transparent text-white font-bold focus:outline-none cursor-pointer"
            >
              {[2024, 2025, 2026, 2027].map((y) => (
                <option key={y} value={y} className="bg-slate-900 text-white">
                  Tahun Buku {y}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleExportSummaryPdf}
            disabled={isExportingPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-blue-950 font-bold text-xs shadow-md hover:bg-blue-50 transition cursor-pointer disabled:opacity-60"
          >
            <Printer className="w-4 h-4 text-blue-900" />
            <span>Cetak Rekap (I–III) PDF</span>
          </button>

          <button
            onClick={handleExportMembersPdf}
            disabled={isExportingPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md transition cursor-pointer disabled:opacity-60"
          >
            <FileText className="w-4 h-4 text-emerald-100" />
            <span>Export PDF Anggota</span>
          </button>
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>I. Hasil Usaha</span>
            <span className="p-1.5 rounded-lg bg-blue-50 text-blue-900">
              <Coins className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-black font-mono text-slate-900">
            {formatRupiah(totalHasilUsaha)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Setelah biaya ops {formatIdPercent(shuState.operationalRatePct)}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>II. Total Biaya</span>
            <span className="p-1.5 rounded-lg bg-red-50 text-red-800">
              <Receipt className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-black font-mono text-red-900">
            {formatRupiah(totalBiayaAll)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            RAT {formatRupiah(totalBiayaRat)} &bull; Lainnya {formatRupiah(totalBiayaLainnya)}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>SHU Dibagikan</span>
            <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-900">
              <TrendingUp className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-black font-mono text-indigo-950">
            {formatRupiah(shuDibagikan)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Hasil Usaha − Total Biaya
          </div>
        </div>

        <div className="bg-emerald-50/30 rounded-2xl border-2 border-emerald-500/40 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-emerald-800">
            <span>SHU untuk Anggota</span>
            <span className="p-1.5 rounded-lg bg-emerald-100 text-emerald-800">
              <CheckCircle2 className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-black font-mono text-emerald-700">
            {formatRupiah(shuUntukAnggota)}
          </div>
          <div className="text-[11px] text-emerald-800/80 mt-1">
            {formatIdPercent(anggotaPct)} &bull; {formulaResult.jumlahAnggota} anggota berhak
          </div>
        </div>
      </div>

      {/* 4-Tab Navigation */}
      <div className="flex flex-wrap border-b border-slate-200 bg-white rounded-t-2xl px-4 sm:px-6 pt-3 gap-2 sm:gap-6 text-xs font-bold">
        {[
          { id: 'hasil_usaha' as const, label: 'I. Hasil Usaha', icon: FileSpreadsheet, badge: 'Input' },
          { id: 'biaya_shu' as const, label: 'II. Biaya & SHU', icon: Receipt, badge: 'Input' },
          { id: 'pembagian' as const, label: 'III. Pembagian SHU', icon: PieChart, badge: 'Formula' },
          { id: 'anggota' as const, label: 'IV. Rincian Per Anggota', icon: Users, badge: 'Formula' },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`pb-3 border-b-2 transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                active
                  ? 'border-blue-900 text-blue-950 font-black'
                  : 'border-transparent text-slate-400 hover:text-slate-700'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ==================== TAB I: HASIL USAHA ==================== */}
      {activeTab === 'hasil_usaha' && (
        <div className="bg-white rounded-b-2xl border border-t-0 border-slate-200 p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                I. Hasil Usaha — Tahun Buku {selectedYear}
              </h3>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px] border-y border-slate-300">
                <tr>
                  <th className="py-3 px-3 text-center w-12">No</th>
                  <th className="py-3 px-4">Unit Usaha</th>
                  <th className="py-3 px-4 text-right bg-blue-50/70" title="Terhubung otomatis dari Laporan Unit Usaha & Jasa Simpan Pinjam tahun berjalan">
                    <span className="inline-flex items-center justify-end gap-1">
                      Laba (Rp)
                      <Lock className="w-3 h-3 text-blue-700" />
                    </span>
                  </th>
                  <th className="py-3 px-4 text-right bg-amber-50/70">Perputaran Modal (Rp)</th>
                  <th className="py-3 px-4 text-right">
                    Biaya Operasional ({formatIdPercent(shuState.operationalRatePct)})
                  </th>
                  <th className="py-3 px-4 text-right text-emerald-800">Hasil Usaha (Rp)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {unitCalculated.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-slate-50 transition">
                    <td className="py-3 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-3 px-4 font-bold text-slate-900">{item.name}</td>
                    <td className="py-3 px-4 text-right bg-blue-50/25">
                      <span
                        className="font-mono font-bold text-slate-900"
                        title={
                          item.key === 'simpan_pinjam'
                            ? `Otomatis dari total jasa/bunga pinjaman tahun ${selectedYear}`
                            : `Otomatis dari Laba Bersih Laporan Unit Usaha tahun ${selectedYear}`
                        }
                      >
                        {formatIdNumber(item.laba, true)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right bg-amber-50/30">
                      {canEditShu ? (
                        <ThousandInput
                          value={item.perputaranModal}
                          onChange={(val) => updateUnitItem(item.id, 'perputaranModal', val)}
                          className="w-36 px-2.5 py-1.5 text-right font-mono text-xs rounded-lg border border-amber-300 bg-white focus:outline-none focus:border-blue-900"
                        />
                      ) : (
                        <span className="font-mono text-slate-700">
                          {formatIdNumber(item.perputaranModal, true)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-600">
                      {formatIdNumber(item.biayaOps, true)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-black text-emerald-700">
                      {formatIdNumber(item.hasilUsaha, true)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                  <td colSpan={2} className="py-3 px-4 text-slate-900 uppercase">
                    Jumlah
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-900">
                    {formatIdNumber(totalLaba, false)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-800">
                    {formatIdNumber(totalModal, false)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-700">
                    {formatIdNumber(totalBiayaOps, false)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-black text-emerald-800 text-sm">
                    {formatIdNumber(totalHasilUsaha, false)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <label className="text-xs font-bold text-slate-700">Tarif biaya operasional:</label>
            {canEditShu ? (
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  max={50}
                  value={shuState.operationalRatePct}
                  onChange={(e) => updateOperationalRate(Number(e.target.value))}
                  className="w-20 px-2.5 py-1.5 text-right font-mono font-bold text-xs rounded-lg border border-amber-300 bg-amber-50/40 focus:outline-none focus:border-blue-900"
                />
                <span className="text-xs font-bold text-slate-700">%</span>
              </div>
            ) : (
              <span className="font-mono font-bold text-xs text-slate-900 px-2.5 py-1 rounded-lg bg-slate-100">
                {formatIdPercent(shuState.operationalRatePct)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB II: BIAYA & SHU ==================== */}
      {activeTab === 'biaya_shu' && (
        <div className="bg-white rounded-b-2xl border border-t-0 border-slate-200 p-6 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                II. Biaya dan Sisa Hasil Usaha — Tahun Buku {selectedYear}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Pajak ({formatIdPercent(taxRatePct)}) otomatis dihitung dari{' '}
                <span className="font-mono">{formatIdPercent(taxRatePct)} × (Hasil Usaha − Jumlah Biaya RAT)</span>.
              </p>
            </div>
            {canEditShu && (
              <button
                type="button"
                onClick={() => setShowAddCostForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Pos Biaya</span>
              </button>
            )}
          </div>

          {canEditShu && showAddCostForm && (
            <form
              onSubmit={handleAddCostItem}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-4 rounded-xl bg-blue-50/60 border border-blue-200"
            >
              <select
                value={newCostGroup}
                onChange={(e) => setNewCostGroup(e.target.value as 'rat' | 'lainnya')}
                className="sm:col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-semibold"
              >
                <option value="rat">Biaya RAT</option>
                <option value="lainnya">Biaya Lainnya</option>
              </select>
              <input
                type="text"
                placeholder="Nama uraian biaya..."
                value={newCostUraian}
                onChange={(e) => setNewCostUraian(e.target.value)}
                className="sm:col-span-5 px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                required
              />
              <ThousandInput
                value={Number(newCostNominal) || 0}
                onChange={(val) => setNewCostNominal(val === 0 ? '' : String(val))}
                placeholder="Nominal (Rp)"
                className="sm:col-span-2 px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-mono text-right"
              />
              <input
                type="number"
                min={1}
                placeholder="Qty"
                value={newCostQty}
                onChange={(e) => setNewCostQty(e.target.value)}
                className="sm:col-span-1 px-2 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-mono text-center"
              />
              <button
                type="submit"
                className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                Simpan
              </button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px] border-y border-slate-300">
                <tr>
                  <th className="py-3 px-3 text-center w-12">No</th>
                  <th className="py-3 px-4">Uraian</th>
                  <th className="py-3 px-4 text-right bg-amber-50/70">Nominal (Rp)</th>
                  <th className="py-3 px-3 text-center bg-amber-50/70 w-24">Qty</th>
                  <th className="py-3 px-4 text-right">Jumlah (Rp)</th>
                  {canEditShu && <th className="py-3 px-2 w-10"></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {/* Group: Biaya RAT */}
                {ratCalculated.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-slate-50 transition">
                    <td className="py-2.5 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-4">
                      {canEditShu ? (
                        <input
                          type="text"
                          value={item.uraian}
                          onChange={(e) => updateCostItem(item.id, { uraian: e.target.value })}
                          className="w-full px-2 py-1 text-xs rounded border border-transparent hover:border-slate-200 focus:border-blue-900 focus:outline-none"
                        />
                      ) : (
                        <span className="font-medium text-slate-900">{item.uraian}</span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-right bg-amber-50/25">
                      {canEditShu ? (
                        <ThousandInput
                          value={item.nominal}
                          onChange={(val) => updateCostItem(item.id, { nominal: val })}
                          className="w-32 px-2 py-1 text-right font-mono text-xs rounded border border-amber-300 bg-white focus:outline-none focus:border-blue-900"
                        />
                      ) : (
                        <span className="font-mono">{formatIdNumber(item.nominal, false)}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-center bg-amber-50/25">
                      {canEditShu ? (
                        <input
                          type="number"
                          min={0}
                          value={item.qty}
                          onChange={(e) =>
                            updateCostItem(item.id, { qty: Math.max(0, Math.round(Number(e.target.value) || 0)) })
                          }
                          className="w-16 px-2 py-1 text-center font-mono text-xs rounded border border-amber-300 bg-white focus:outline-none focus:border-blue-900"
                        />
                      ) : (
                        <span className="font-mono">{item.qty}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                      {formatIdNumber(item.jumlah, true)}
                    </td>
                    {canEditShu && (
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteCostItem(item.id)}
                          className="p-1 text-slate-400 hover:text-red-600 transition cursor-pointer"
                          title="Hapus baris"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}

                {/* Subtotal Biaya RAT */}
                <tr className="bg-blue-50/70 font-bold border-y border-blue-200">
                  <td colSpan={4} className="py-2.5 px-4 text-right text-blue-950">
                    Jumlah Biaya RAT
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-black text-blue-950">
                    {formatIdNumber(totalBiayaRat, false)}
                  </td>
                  {canEditShu && <td />}
                </tr>

                {/* Group: Biaya Lainnya (THR, Pajak, dst.) */}
                {otherCalculated.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-slate-50 transition">
                    <td className="py-2.5 px-3 text-center font-mono text-slate-500">
                      {ratCalculated.length + idx + 1}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {item.autoKind === 'pajak' ? (
                          <>
                            <span className="font-medium text-slate-900">Pajak</span>
                            {canEditShu ? (
                              <div className="inline-flex items-center gap-1 bg-amber-50 border border-amber-300 rounded-md px-1.5 py-0.5">
                                <input
                                  type="number"
                                  step={0.1}
                                  min={0}
                                  max={100}
                                  value={taxRatePct}
                                  onChange={(e) => updateTaxRate(Number(e.target.value))}
                                  className="w-14 text-right font-mono font-bold text-xs text-slate-900 bg-transparent focus:outline-none"
                                  title="Ubah persentase pajak"
                                />
                                <span className="text-[11px] font-bold text-slate-700">%</span>
                              </div>
                            ) : (
                              <span className="font-mono font-semibold text-blue-900">
                                ({formatIdPercent(taxRatePct)})
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 inline-flex items-center gap-1">
                              <Lock className="w-2.5 h-2.5" />
                              Rumus Otomatis
                            </span>
                          </>
                        ) : canEditShu ? (
                          <input
                            type="text"
                            value={item.uraian}
                            onChange={(e) => updateCostItem(item.id, { uraian: e.target.value })}
                            className="flex-1 min-w-[160px] px-2 py-1 text-xs font-medium rounded border border-transparent hover:border-slate-200 focus:border-blue-900 focus:outline-none"
                          />
                        ) : (
                          <span className="font-medium text-slate-900">{item.uraian}</span>
                        )}
                        {item.autoKind === 'thr' && canEditShu && (
                          <button
                            type="button"
                            onClick={() =>
                              updateCostItem(item.id, {
                                manualOverride: !item.manualOverride,
                                qty: item.manualOverride ? eligibleMembersCount : item.effectiveQty,
                              })
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                              !item.manualOverride
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {!item.manualOverride ? 'Qty Auto Anggota' : 'Qty Manual'}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-4 text-right bg-amber-50/25">
                      {canEditShu && item.autoKind !== 'pajak' ? (
                        <ThousandInput
                          value={item.effectiveNominal}
                          onChange={(val) => updateCostItem(item.id, { nominal: val })}
                          className="w-32 px-2 py-1 text-right font-mono text-xs rounded border border-amber-300 bg-white focus:outline-none focus:border-blue-900"
                        />
                      ) : (
                        <span className="font-mono font-semibold text-blue-900">
                          {formatIdNumber(item.effectiveNominal, false)}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-center bg-amber-50/25">
                      {canEditShu && !(item.autoKind === 'thr' && !item.manualOverride) && item.autoKind !== 'pajak' ? (
                        <input
                          type="number"
                          min={0}
                          value={item.effectiveQty}
                          onChange={(e) =>
                            updateCostItem(item.id, { qty: Math.max(0, Math.round(Number(e.target.value) || 0)) })
                          }
                          className="w-16 px-2 py-1 text-center font-mono text-xs rounded border border-amber-300 bg-white focus:outline-none focus:border-blue-900"
                        />
                      ) : (
                        <span className="font-mono font-semibold text-blue-900">
                          {item.effectiveQty}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                      {formatIdNumber(item.jumlah, true)}
                    </td>
                    {canEditShu && (
                      <td className="py-2 px-2 text-center">
                        {!item.autoKind && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCostItem(item.id)}
                            className="p-1 text-slate-400 hover:text-red-600 transition cursor-pointer"
                            title="Hapus baris"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}

                {/* TOTAL BIAYA */}
                <tr className="bg-slate-100 font-black border-t-2 border-slate-400">
                  <td colSpan={4} className="py-3 px-4 text-right text-slate-900 uppercase">
                    Total Biaya
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-red-800 text-sm">
                    {formatIdNumber(totalBiayaAll, false)}
                  </td>
                  {canEditShu && <td />}
                </tr>
              </tbody>
            </table>
          </div>

          {/* Summary Box matching Excel bottom of Sheet II */}
          <div className="max-w-lg ml-auto border border-slate-300 rounded-xl overflow-hidden text-xs">
            <div className="flex justify-between px-4 py-2.5 bg-white border-b border-slate-200">
              <span className="font-semibold text-slate-700">Hasil Usaha (dari Bagian I)</span>
              <span className="font-mono font-bold text-slate-900">
                {formatIdNumber(totalHasilUsaha, false)}
              </span>
            </div>
            <div className="flex justify-between px-4 py-2.5 bg-white border-b border-slate-200">
              <span className="font-semibold text-slate-700">Dikurangi Total Biaya</span>
              <span className="font-mono font-bold text-red-800">
                {formatIdNumber(totalBiayaAll, false)}
              </span>
            </div>
            <div className="flex justify-between px-4 py-3 bg-emerald-50 border-t border-emerald-200">
              <span className="font-black text-emerald-900 uppercase">
                Sisa Hasil Usaha (SHU) yang Dibagikan
              </span>
              <span className="font-mono font-black text-emerald-700 text-sm">
                {formatIdNumber(shuDibagikan, false)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB III: PEMBAGIAN SHU ==================== */}
      {activeTab === 'pembagian' && (
        <div className="bg-white rounded-b-2xl border border-t-0 border-slate-200 p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                III. Pembagian SHU — Tahun Buku {selectedYear}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Dihitung otomatis dari SHU yang Dibagikan ({formatRupiah(shuDibagikan)}) sesuai persentase pembagian.
              </p>
            </div>
            {canEditShu && (
              <button
                type="button"
                onClick={handleResetDistRules}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-700 transition cursor-pointer"
              >
                <span>Reset Default ART</span>
              </button>
            )}
          </div>

          {Math.abs(totalDistPct - 100) > 0.01 && (
            <div className="max-w-3xl px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 text-xs font-medium">
              Total persentase saat ini <strong>{formatIdPercent(totalDistPct, 1)}</strong> (disarankan tepat <strong>100,0%</strong>).
            </div>
          )}

          <div className="overflow-x-auto max-w-3xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px] border-y border-slate-300">
                <tr>
                  <th className="py-3 px-3 text-center w-12">No</th>
                  <th className="py-3 px-4">Pos Pembagian</th>
                  <th className="py-3 px-4 text-center w-36 bg-amber-50/70">Persentase</th>
                  <th className="py-3 px-4 text-right w-44">Jumlah (Rp)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {distCalculated.map((d, idx) => {
                  const highlight = Boolean(d.isAnggota);
                  return (
                    <tr
                      key={d.id}
                      className={highlight ? 'bg-emerald-50/70 font-bold' : 'hover:bg-slate-50'}
                    >
                      <td className="py-3 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                      <td className={`py-3 px-4 ${highlight ? 'text-emerald-900 font-black' : 'text-slate-900 font-semibold'}`}>
                        {d.uraian}
                      </td>
                      <td className="py-2 px-4 text-center bg-amber-50/25">
                        {canEditShu ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              step={0.1}
                              min={0}
                              max={100}
                              value={d.persentase}
                              onChange={(e) => updateDistPercentage(d.id, Number(e.target.value))}
                              className="w-20 px-2 py-1 text-right font-mono font-bold text-xs rounded border border-amber-300 bg-white focus:outline-none focus:border-blue-900"
                            />
                            <span className="text-xs font-bold text-slate-600">%</span>
                          </div>
                        ) : (
                          <span className="font-mono font-semibold text-slate-700">
                            {formatIdPercent(d.persentase, 1)}
                          </span>
                        )}
                      </td>
                      <td className={`py-3 px-4 text-right font-mono ${highlight ? 'text-emerald-800 font-black text-sm' : 'text-slate-900 font-bold'}`}>
                        {formatIdNumber(d.nominal, false)}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-100 font-black border-t-2 border-slate-400">
                  <td colSpan={2} className="py-3 px-4 text-slate-900 uppercase">
                    Jumlah
                  </td>
                  <td className={`py-3 px-4 text-center font-mono ${Math.abs(totalDistPct - 100) > 0.01 ? 'text-red-700' : 'text-slate-900'}`}>
                    {formatIdPercent(totalDistPct, 1)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-900 text-sm">
                    {formatIdNumber(totalDistNominal, false)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB IV: RINCIAN SHU PER ANGGOTA ==================== */}
      {activeTab === 'anggota' && (
        <div className="bg-white rounded-b-2xl border border-t-0 border-slate-200 p-6 shadow-xs space-y-5">
          {/* Header & Export buttons */}
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Perhitungan SHU Anggota — Tahun Buku {selectedYear}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Seluruh angka dihitung otomatis dengan formula. Klik salah satu baris untuk melihat rincian rumus &amp; unduh slip PDF per anggota.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportMembersPdf}
                disabled={isExportingPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs shadow-sm transition cursor-pointer disabled:opacity-60"
              >
                <FileText className="w-4 h-4 text-blue-200" />
                <span>Export PDF Formal</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition cursor-pointer"
              >
                <Download className="w-4 h-4 text-emerald-100" />
                <span>Unduh Excel (CSV)</span>
              </button>
            </div>
          </div>

          {/* Excel-matching Top Summary & Component Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Parameters Table */}
            <div className="lg:col-span-7 border border-slate-300 rounded-xl overflow-hidden text-xs">
              <table className="w-full border-collapse">
                <tbody className="divide-y divide-slate-200">
                  <tr className="bg-slate-50 font-bold">
                    <td className="py-2 px-3 text-slate-900">SHU untuk Anggota</td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-800">
                      {formatIdNumber(formulaResult.shuUntukAnggota, false)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-3 text-slate-700">Jumlah anggota berhak</td>
                    <td className="py-1.5 px-3 text-right font-mono text-slate-900">
                      {formatIdNumber(formulaResult.jumlahAnggota, false)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-3 text-slate-700">Total simpanan anggota (tahun {selectedYear})</td>
                    <td className="py-1.5 px-3 text-right font-mono text-slate-900">
                      {formatIdNumber(formulaResult.totalSimpananAnggota, false)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-3 text-slate-700">Jasa simpanan berjangka</td>
                    <td className="py-1.5 px-3 text-right font-mono text-slate-900">
                      {formatIdNumber(formulaResult.jasaSimpananBerjangka, false)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-3 text-slate-700">
                      {formulaResult.usedFallbackLoanDenominator
                        ? 'Pembagi jasa pinjaman (total bunga anggota)'
                        : 'Pembagi jasa pinjaman (laba Simpan Pinjam + jasa berjangka)'}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono text-slate-900">
                      {formatIdNumber(formulaResult.pembagiJasaPinjaman, false)}
                    </td>
                  </tr>
                  <tr className="bg-slate-50 font-bold">
                    <td className="py-2 px-3 text-slate-900">
                      Total SHU diterima anggota (setelah pembulatan)
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-slate-900">
                      {formatIdNumber(formulaResult.totalShuDiterima, false)}
                    </td>
                  </tr>
                  <tr className={formulaResult.selisihPembulatan < 0 && Math.abs(formulaResult.selisihPembulatan) > formulaResult.jumlahAnggota ? 'bg-amber-50' : 'bg-emerald-50/50'}>
                    <td className="py-2 px-3 font-semibold text-slate-800">
                      Selisih: dana tersedia dikurangi yang dibagikan
                    </td>
                    <td className={`py-2 px-3 text-right font-mono font-bold ${formulaResult.selisihPembulatan < 0 && Math.abs(formulaResult.selisihPembulatan) > formulaResult.jumlahAnggota ? 'text-amber-800' : 'text-emerald-800'}`}>
                      {formatIdNumber(formulaResult.selisihPembulatan, false)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Right Komponen | Porsi | Dana | Tarif Table (Read-only Formula) */}
            <div className="lg:col-span-5 border border-slate-300 rounded-xl overflow-hidden text-xs">
              <table className="w-full border-collapse">
                <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-300">
                  <tr>
                    <th className="py-2 px-3 text-left">Komponen</th>
                    <th className="py-2 px-2 text-center">Porsi</th>
                    <th className="py-2 px-3 text-right">Dana (Rp)</th>
                    <th className="py-2 px-3 text-right">Tarif</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="py-2 px-3 font-semibold text-slate-900">Jasa Usaha</td>
                    <td className="py-2 px-2 text-center font-mono">{formulaResult.porsiUsaha}%</td>
                    <td className="py-2 px-3 text-right font-mono">{formatIdNumber(formulaResult.danaJasaUsaha, false)}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-blue-900">
                      {formatIdTarif(formulaResult.tarifJasaUsaha, 0)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-semibold text-slate-900">Jasa Simpanan</td>
                    <td className="py-2 px-2 text-center font-mono">{formulaResult.porsiSimpanan}%</td>
                    <td className="py-2 px-3 text-right font-mono">{formatIdNumber(formulaResult.danaJasaSimpanan, false)}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-blue-900">
                      {formatIdTarif(formulaResult.tarifJasaSimpanan, 4)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-semibold text-slate-900">Jasa Pinjaman</td>
                    <td className="py-2 px-2 text-center font-mono">{formulaResult.porsiPinjaman}%</td>
                    <td className="py-2 px-3 text-right font-mono">{formatIdNumber(formulaResult.danaJasaPinjaman, false)}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-blue-900">
                      {formatIdTarif(formulaResult.tarifJasaPinjaman, 4)}
                    </td>
                  </tr>
                  <tr className="bg-slate-100 font-black border-t border-slate-300">
                    <td className="py-2 px-3 text-slate-900">Jumlah</td>
                    <td className="py-2 px-2 text-center font-mono text-slate-900">
                      {totalPorsiAnggota}%
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-800">
                      {formatIdNumber(formulaResult.shuUntukAnggota, false)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-400">-</td>
                  </tr>
                </tbody>
              </table>
              <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-[10px] text-slate-600 leading-relaxed">
                <strong>Rumus:</strong> JU = Dana JU ÷ Jml Anggota &bull; JS = Simpanan × Tarif JS &bull; JP = Jasa Pinjaman × Tarif JP
              </div>
            </div>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl bg-blue-50/60 border border-blue-200 text-[11px] text-blue-950 flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
            <span>
              <strong>Sumber Data Otomatis:</strong> Simpanan Anggota = transaksi Simpanan Pokok + Wajib pada tahun buku {selectedYear} saja; Jasa Pinjaman = bunga angsuran pinjaman tahun {selectedYear}; Jasa Simpanan Berjangka = bunga bilyet aktif tahun {selectedYear}. Tidak ada input manual pada tab ini.
            </span>
          </div>

          {/* Search & Status Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Cari nama, no. register, atau unit kerja..."
                value={searchMember}
                onChange={(e) => setSearchMember(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-900"
              />
            </div>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as 'semua' | 'aktif' | 'pasif')}
              className="px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-900 cursor-pointer"
            >
              <option value="semua">Semua Status Berhak ({formulaResult.jumlahAnggota})</option>
              <option value="aktif">Aktif</option>
              <option value="pasif">Pasif</option>
            </select>
            <div className="text-xs text-slate-500 sm:ml-auto">
              Menampilkan <strong className="text-slate-900">{filteredRows.length}</strong> anggota
            </div>
          </div>

          {/* Main Grouped-Header Member Table */}
          <div className="overflow-x-auto border border-slate-300 rounded-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-200 text-slate-900 font-bold text-[10px] uppercase tracking-wider border-b border-slate-300">
                  <th rowSpan={2} className="py-2.5 px-2.5 text-center border-r border-slate-300 w-10">No</th>
                  <th rowSpan={2} className="py-2.5 px-3 text-center border-r border-slate-300 w-24">No. Reg</th>
                  <th rowSpan={2} className="py-2.5 px-3 border-r border-slate-300 min-w-[180px]">Nama</th>
                  <th rowSpan={2} className="py-2.5 px-3 border-r border-slate-300 min-w-[130px]">Unit Kerja</th>
                  <th rowSpan={2} className="py-2.5 px-3 text-right border-r border-slate-300">
                    Simpanan<br />Tahun {selectedYear}
                  </th>
                  <th rowSpan={2} className="py-2.5 px-3 text-right border-r border-slate-300">
                    Jasa Pinjaman<br />{selectedYear}
                  </th>
                  <th colSpan={3} className="py-1.5 px-3 text-center bg-blue-900 text-white border-r border-slate-300">
                    Rincian SHU (Rp)
                  </th>
                  <th rowSpan={2} className="py-2.5 px-3 text-right bg-emerald-100 text-emerald-900 border-r border-slate-300">
                    Total SHU<br />Anggota
                  </th>
                  <th rowSpan={2} className="py-2.5 px-2 text-center w-16">Aksi</th>
                </tr>
                <tr className="bg-blue-50 text-blue-950 font-bold text-[10px] uppercase border-b border-slate-300">
                  <th className="py-1.5 px-2.5 text-right border-r border-slate-300">Jasa Usaha</th>
                  <th className="py-1.5 px-2.5 text-right border-r border-slate-300">Jasa Simpanan</th>
                  <th className="py-1.5 px-2.5 text-right border-r border-slate-300">Jasa Pinjaman</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-8 text-center text-slate-500 text-xs">
                      Tidak ada anggota yang sesuai filter pencarian.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row, idx) => (
                    <tr
                      key={row.memberId}
                      onClick={() => setSelectedMemberRow(row)}
                      className="hover:bg-blue-50/50 transition cursor-pointer"
                    >
                      <td className="py-2 px-2.5 text-center font-mono text-slate-500 border-r border-slate-200">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-[11px] text-slate-600 border-r border-slate-200">
                        {row.memberId}
                      </td>
                      <td className="py-2 px-3 font-bold text-slate-900 border-r border-slate-200">
                        {row.name}
                      </td>
                      <td className="py-2 px-3 text-slate-600 border-r border-slate-200">
                        {row.job || '-'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono border-r border-slate-200">
                        {formatIdNumber(row.totalSimpanan, true)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono border-r border-slate-200">
                        {formatIdNumber(row.jasaPinjamanBasis, true)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono border-r border-slate-200">
                        {formatIdNumber(row.jasaUsaha, true)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono border-r border-slate-200">
                        {formatIdNumber(row.jasaSimpanan, true)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono border-r border-slate-200">
                        {formatIdNumber(row.jasaPinjaman, true)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-black text-emerald-700 bg-emerald-50/30 border-r border-slate-200">
                        {formatIdNumber(row.totalShu, false)}
                      </td>
                      <td
                        className="py-2 px-2 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedMemberRow(row)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-blue-900 hover:bg-blue-100 transition cursor-pointer"
                            title="Lihat Rincian Rumus"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportSingleSlipPdf(row)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-100 transition cursor-pointer"
                            title="Unduh Slip SHU (PDF)"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-200 font-black border-t-2 border-slate-400 text-xs">
                <tr>
                  <td colSpan={4} className="py-2.5 px-3 text-center text-slate-900 uppercase border-r border-slate-300">
                    Jumlah Total ({filteredRows.length} Anggota)
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono border-r border-slate-300">
                    {formatIdNumber(
                      filteredRows.reduce((s, r) => s + r.totalSimpanan, 0),
                      false
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono border-r border-slate-300">
                    {formatIdNumber(
                      filteredRows.reduce((s, r) => s + r.jasaPinjamanBasis, 0),
                      false
                    )}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono border-r border-slate-300">
                    {formatIdNumber(
                      filteredRows.reduce((s, r) => s + r.jasaUsaha, 0),
                      false
                    )}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono border-r border-slate-300">
                    {formatIdNumber(
                      filteredRows.reduce((s, r) => s + r.jasaSimpanan, 0),
                      false
                    )}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono border-r border-slate-300">
                    {formatIdNumber(
                      filteredRows.reduce((s, r) => s + r.jasaPinjaman, 0),
                      false
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-900 bg-emerald-100 border-r border-slate-300">
                    {formatIdNumber(
                      filteredRows.reduce((s, r) => s + r.totalShu, 0),
                      false
                    )}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* ==================== MODAL DETAIL RUMUS PER ANGGOTA ==================== */}
      {selectedMemberRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => setSelectedMemberRow(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-gradient-to-r from-blue-950 to-blue-900 px-5 py-4 text-white flex items-start justify-between">
              <div>
                <div className="text-[10px] font-black uppercase tracking-wider text-blue-200">
                  Rincian Formula SHU — Tahun Buku {selectedYear}
                </div>
                <h4 className="text-base font-black mt-0.5">{selectedMemberRow.name}</h4>
                <div className="text-[11px] font-mono text-blue-200">
                  {selectedMemberRow.memberId} &bull; {selectedMemberRow.job || '-'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMemberRow(null)}
                className="p-1 rounded-lg hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Simpanan Tahun {selectedYear}</div>
                  <div className="font-mono font-black text-slate-900 mt-0.5">
                    {formatRupiah(selectedMemberRow.totalSimpanan)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Jasa Pinjaman</div>
                  <div className="font-mono font-black text-slate-900 mt-0.5">
                    {formatRupiah(selectedMemberRow.jasaPinjamanBasis)}
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
                <div className="p-3 flex justify-between items-start gap-2">
                  <div>
                    <div className="font-bold text-slate-900">Jasa Usaha ({formulaResult.porsiUsaha}%)</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {formatRupiah(formulaResult.danaJasaUsaha)} ÷ {formulaResult.jumlahAnggota} anggota
                    </div>
                  </div>
                  <div className="font-mono font-bold text-slate-900">
                    {formatRupiah(selectedMemberRow.jasaUsaha)}
                  </div>
                </div>
                <div className="p-3 flex justify-between items-start gap-2">
                  <div>
                    <div className="font-bold text-slate-900">Jasa Simpanan ({formulaResult.porsiSimpanan}%)</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {formatIdNumber(selectedMemberRow.totalSimpanan, false)} × {formatIdTarif(formulaResult.tarifJasaSimpanan, 4)}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-slate-900">
                    {formatRupiah(selectedMemberRow.jasaSimpanan)}
                  </div>
                </div>
                <div className="p-3 flex justify-between items-start gap-2">
                  <div>
                    <div className="font-bold text-slate-900">Jasa Pinjaman ({formulaResult.porsiPinjaman}%)</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {formatIdNumber(selectedMemberRow.jasaPinjamanBasis, false)} × {formatIdTarif(formulaResult.tarifJasaPinjaman, 4)}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-slate-900">
                    {formatRupiah(selectedMemberRow.jasaPinjaman)}
                  </div>
                </div>
                <div className="p-3 bg-emerald-50 flex justify-between items-center">
                  <div className="font-black text-emerald-900 uppercase">Total SHU Diterima</div>
                  <div className="font-mono font-black text-emerald-700 text-base">
                    {formatRupiah(selectedMemberRow.totalShu)}
                  </div>
                </div>
              </div>

              <div className="text-[11px] italic text-slate-600 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
                Terbilang: &ldquo;{terbilangRupiah(selectedMemberRow.totalShu)}&rdquo;
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedMemberRow(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 transition cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={() => handleExportSingleSlipPdf(selectedMemberRow)}
                  disabled={isExportingPdf}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold transition cursor-pointer disabled:opacity-60"
                >
                  <FileText className="w-4 h-4" />
                  <span>Unduh Slip SHU (PDF)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
