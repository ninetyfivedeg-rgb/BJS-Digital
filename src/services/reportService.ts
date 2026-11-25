import { supabase } from '../lib/supabase';
import {
  Member,
  SavingsTransaction,
  Loan,
  LoanRepayment,
  CashFlowRecord,
  BusinessUnitTransaction,
  BusinessUnitReport,
  CooperativeSummary,
  SimpanPinjamCashMutation,
  UserRole,
} from '../types';
import { mapSupabaseMemberToMember } from './memberService';
import { mapSupabaseSavingsToSavings } from './savingsService';
import { mapSupabaseLoanToLoan, mapSupabaseRepaymentToRepayment } from './loanService';
import { mapSupabaseCashFlowToCashFlow } from './cashFlowService';
import { mapSupabaseBuTxToBusinessUnitTransaction } from './businessUnitService';
import { extractSpCashMutationsFromCashFlow } from './spCashService';
import {
  computeCooperativeSummary,
  calculateBusinessUnitReports,
  calculateLoanRemaining,
} from '../utils/storage';

export interface ReportNeracaSakEtap {
  kasKoperasi: number; // Total Kas & Bank
  kasTunaiFisik: number; // 1a. Kas Tunai Fisik
  kasDiBank: number; // 1b. Kas di Bank
  piutangPinjaman: number;
  totalAktiva: number;
  totalKewajiban: number;
  simpananBerjangka: number;
  simpananPokok: number;
  simpananWajib: number;
  modalAwal: number;
  labaUnitUsaha: number;
  pendapatanJasa: number;
  shuTahunBerjalan: number;
  totalEkuitas: number;
  totalPasiva: number;
  selisihNeraca: number;
  isBalanced: boolean;
}

export interface ReportAggregateResult {
  summary: CooperativeSummary;
  members: Member[];
  savings: SavingsTransaction[];
  loans: Loan[];
  repayments: LoanRepayment[];
  cashFlow: CashFlowRecord[];
  businessTransactions: BusinessUnitTransaction[];
  unitReports: BusinessUnitReport[];
  neraca: ReportNeracaSakEtap;
  fromSupabase: boolean;
  error: string | null;
}

/**
 * Menghitung neraca posisi keuangan standar SAK ETAP Koperasi
 * secara jujur dan transparan:
 * - SHU Tahun Berjalan murni dihitung dari realisasi pendapatan dikurangi beban (bukan angka balancing artifisial).
 * - Selisih neraca dihitung dari Total Aktiva - Total Pasiva tanpa plug balancing paksa.
 */
export function computeNeracaSakEtap(summary: CooperativeSummary): ReportNeracaSakEtap {
  const kasKoperasi = summary.totalCash || 0;
  const kasTunaiFisik = summary.totalCashFisik ?? 0;
  const kasDiBank = summary.totalCashBank ?? 0;
  const piutangPinjaman = summary.totalOutstandingLoans || 0;
  const totalAktiva = kasKoperasi + piutangPinjaman;

  // Pasiva: Kewajiban (Simpanan Berjangka 6% p.a.)
  const simpananBerjangka = summary.totalSavings.berjangka || 0;
  const totalKewajiban = simpananBerjangka;

  // Ekuitas: Modal Sendiri & SHU Realisasi
  const simpananPokok = summary.totalSavings.pokok || 0;
  const simpananWajib = summary.totalSavings.wajib || 0;
  const modalAwal = summary.modalAwal || 0;
  const labaUnitUsaha = summary.totalBusinessProfit || 0;
  const pendapatanJasa = summary.totalInterestEarned || 0;

  // Realisasi SHU Tahun Berjalan murni dari hasil usaha riil (pendapatan jasa + laba unit usaha - beban operasional)
  // TIDAK menggunakan angka penyeimbang artifisial, dan tidak menggunakan Math.max(0, ...) agar jika rugi tetap tercermin secara transparan.
  const shuTahunBerjalan =
    (summary.totalBusinessProfit || 0) +
    (summary.totalInterestEarned || 0) -
    (summary.totalExpenses || 0);

  // Total Ekuitas = Modal Sendiri (Pokok + Wajib + Modal Awal) + SHU Realisasi Tahun Berjalan
  // Catatan Akuntansi SAK ETAP: Laba Unit Usaha dan Pendapatan Jasa Pinjaman adalah komponen pembentuk
  // SHU Tahun Berjalan (Laba/Rugi), sehingga TIDAK boleh ditambahkan ulang agar tidak terjadi double-counting.
  const totalEkuitas =
    simpananPokok +
    simpananWajib +
    modalAwal +
    shuTahunBerjalan;

  const totalPasiva = totalKewajiban + totalEkuitas;
  const selisihNeraca = totalAktiva - totalPasiva;
  const isBalanced = Math.abs(selisihNeraca) === 0;

  return {
    kasKoperasi,
    kasTunaiFisik,
    kasDiBank,
    piutangPinjaman,
    totalAktiva,
    totalKewajiban,
    simpananBerjangka,
    simpananPokok,
    simpananWajib,
    modalAwal,
    labaUnitUsaha,
    pendapatanJasa,
    shuTahunBerjalan,
    totalEkuitas,
    totalPasiva,
    selisihNeraca,
    isBalanced,
  };
}

/**
 * Mengambil dan mengagregasi data resmi Laporan Keuangan langsung dari tabel Supabase PostgreSQL:
 * 1. members (anggota)
 * 2. savings_transactions (simpanan pokok, wajib, berjangka)
 * 3. loans (pinjaman & plafon)
 * 4. loan_repayments (angsuran pokok & bunga pinjaman) -> PERHATIAN: menggunakan created_at (bukan payment_date)
 * 5. cash_flow_records (arus kas masuk & keluar)
 * 6. business_units (unit usaha aktif)
 * 7. business_unit_transactions (pendapatan & beban unit usaha)
 *
 * Menerapkan pola READ-ONLY:
 * - Tidak melakukan INSERT, UPDATE, atau DELETE apa pun.
 * - Tidak membuat audit log baru.
 * - Menghormati batasan RLS per role pengguna (Pengurus vs Anggota).
 * - Menggunakan fallback ke dummy/localStorage jika koneksi database mengalami kendala.
 */
function getEmptyReportData(errorMessage: string): ReportAggregateResult {
  const emptyReports = calculateBusinessUnitReports([]);
  const emptySummary = computeCooperativeSummary([], [], [], [], [], [], []);
  const emptyNeraca = computeNeracaSakEtap(emptySummary);
  return {
    summary: emptySummary,
    members: [],
    savings: [],
    loans: [],
    repayments: [],
    cashFlow: [],
    businessTransactions: [],
    unitReports: emptyReports.reports,
    neraca: emptyNeraca,
    fromSupabase: false,
    error: errorMessage,
  };
}

/**
 * Mengambil dan mengagregasi data resmi Laporan Keuangan langsung dari tabel Supabase PostgreSQL
 * tanpa mencampur data dummy atau cadangan localStorage.
 */
export async function fetchReportDataFromSupabase(
  userRole: UserRole = 'super_admin',
  memberId?: string
): Promise<ReportAggregateResult> {
  try {
    const [
      membersRes,
      savingsRes,
      loansRes,
      repaymentsRes,
      schedulesRes,
      cashFlowRes,
      businessUnitsRes,
      buTxRes,
    ] = await Promise.all([
      supabase.from('members').select('*').order('id', { ascending: true }),
      supabase.from('savings_transactions').select('*').order('transaction_date', { ascending: false }),
      supabase.from('loans').select('*').order('created_at', { ascending: false }),
      supabase.from('loan_repayments').select('*').order('created_at', { ascending: false }),
      supabase.from('loan_schedules').select('*').order('installment_no', { ascending: true }),
      supabase.from('cash_flow_records').select('*').order('transaction_date', { ascending: false }),
      supabase.from('business_units').select('*'),
      supabase.from('business_unit_transactions').select('*').order('transaction_date', { ascending: false }),
    ]);

    const failedQueries: string[] = [];
    if (membersRes.error) failedQueries.push(`members: ${membersRes.error.message}`);
    if (savingsRes.error) failedQueries.push(`savings_transactions: ${savingsRes.error.message}`);
    if (loansRes.error) failedQueries.push(`loans: ${loansRes.error.message}`);
    if (repaymentsRes.error) failedQueries.push(`loan_repayments: ${repaymentsRes.error.message}`);
    if (cashFlowRes.error) failedQueries.push(`cash_flow_records: ${cashFlowRes.error.message}`);
    if (businessUnitsRes.error) failedQueries.push(`business_units: ${businessUnitsRes.error.message}`);
    if (buTxRes.error) failedQueries.push(`business_unit_transactions: ${buTxRes.error.message}`);

    if (failedQueries.length > 0) {
      console.warn('Gagal memuat agregasi laporan dari Supabase pada query:', failedQueries.join('; '));
      return getEmptyReportData('Gagal memuat data laporan dari server.');
    }

    const rawMembers = membersRes.data || [];
    let mappedMembers: Member[] = rawMembers.map(mapSupabaseMemberToMember);

    const rawSavings = savingsRes.data || [];
    let mappedSavings: SavingsTransaction[] = rawSavings.map((s: any) =>
      mapSupabaseSavingsToSavings(s, mappedMembers)
    );

    const rawRepayments = repaymentsRes.data || [];
    let mappedRepayments: LoanRepayment[] = rawRepayments.map((r: any, idx: number) =>
      mapSupabaseRepaymentToRepayment(r, idx, mappedMembers)
    );

    const rawSchedules = schedulesRes.data || [];
    const rawLoans = loansRes.data || [];
    let mappedLoans: Loan[] = rawLoans.map((l: any) =>
      mapSupabaseLoanToLoan(l, mappedRepayments, mappedMembers, rawSchedules)
    );

    const rawCashFlow = cashFlowRes.data || [];
    const mappedCashFlow: CashFlowRecord[] = rawCashFlow.map(mapSupabaseCashFlowToCashFlow);

    const rawBuTx = buTxRes.data || [];
    const mappedBuTx: BusinessUnitTransaction[] = rawBuTx.map(mapSupabaseBuTxToBusinessUnitTransaction);

    // Mutasi Kas Unit SP langsung dari cash_flow_records
    const spCashMutations: SimpanPinjamCashMutation[] =
      extractSpCashMutationsFromCashFlow(mappedCashFlow);

    if (userRole === 'anggota' && memberId) {
      const cleanMemberId = memberId.toLowerCase().trim();
      mappedMembers = mappedMembers.filter((m) => m.id.toLowerCase().trim() === cleanMemberId);
      mappedSavings = mappedSavings.filter((s) => s.memberId?.toLowerCase().trim() === cleanMemberId);
      mappedLoans = mappedLoans.filter((l) => l.memberId?.toLowerCase().trim() === cleanMemberId);
      mappedRepayments = mappedRepayments.filter((r) => r.memberId?.toLowerCase().trim() === cleanMemberId);
    }

    const buCalc = calculateBusinessUnitReports(mappedBuTx);
    const summary = computeCooperativeSummary(
      mappedMembers,
      mappedSavings,
      mappedLoans,
      mappedRepayments,
      mappedCashFlow,
      mappedBuTx,
      spCashMutations
    );

    const neraca = computeNeracaSakEtap(summary);

    return {
      summary,
      members: mappedMembers,
      savings: mappedSavings,
      loans: mappedLoans,
      repayments: mappedRepayments,
      cashFlow: mappedCashFlow,
      businessTransactions: mappedBuTx,
      unitReports: buCalc.reports,
      neraca,
      fromSupabase: true,
      error: null,
    };
  } catch (err: any) {
    console.error('Terjadi pengecualian saat memuat agregasi laporan:', err);
    return getEmptyReportData('Terjadi kendala jaringan saat memuat laporan.');
  }
}

export type ComparativeAccountKey =
  // Laba Rugi
  | 'pendapatanRefilApar'
  | 'pendapatanPenjualanApar'
  | 'pendapatanSembako'
  | 'pendapatanSimpanPinjam'
  | 'pendapatanAtribut'
  | 'biayaRefilApar'
  | 'biayaPenjualanApar'
  | 'biayaSembako'
  | 'biayaSimpanPinjam'
  | 'biayaAtribut'
  | 'biayaDiLuarUsaha'
  // Neraca - Kas
  | 'kasInduk'
  | 'kasRefilApar'
  | 'kasPenjualanApar'
  | 'kasSembako'
  | 'kasSimpanPinjam'
  | 'kasAtribut'
  // Neraca - Piutang
  | 'piutangRefilApar'
  | 'piutangPenjualanApar'
  | 'piutangSembako'
  | 'piutangSimpanPinjam'
  | 'piutangAtribut'
  // Neraca - Persediaan
  | 'persediaanRefilApar'
  | 'persediaanPenjualanApar'
  | 'persediaanSembako'
  | 'persediaanSimpanPinjam'
  | 'persediaanAtribut'
  // Neraca - Peralatan & Perlengkapan
  | 'peralatanRefilApar'
  | 'peralatanPenjualanApar'
  | 'peralatanSembako'
  | 'peralatanSimpanPinjam'
  | 'peralatanAtribut'
  | 'inventarisLaptop'
  // Neraca - Kewajiban
  | 'utangUsaha'
  | 'simpananSukarelaModalKerja'
  | 'simpananSukarelaSimpanPinjam'
  | 'utangModalKerjaUnit'
  // Neraca - Ekuitas
  | 'simpananWajib'
  | 'simpananPokok'
  | 'labaPeriodeSebelumnya'
  | 'labaTahunSebelumnya'
  | 'pembagianLabaRat'
  | 'labaDitahan'
  | 'labaTahunBerjalan';

export type ComparativeYearOverrides = Partial<Record<ComparativeAccountKey, number>>;
export type ComparativeOverridesByYear = Record<number, ComparativeYearOverrides>;

export interface ComparativeLabaRugiColumn {
  year: number;
  pendapatanRefilApar: number;
  pendapatanPenjualanApar: number;
  pendapatanSembako: number;
  pendapatanSimpanPinjam: number;
  pendapatanAtribut: number;
  totalPendapatan: number;
  biayaRefilApar: number;
  biayaPenjualanApar: number;
  biayaSembako: number;
  biayaSimpanPinjam: number;
  biayaAtribut: number;
  totalBiayaUsaha: number;
  labaKotor: number;
  biayaDiLuarUsaha: number;
  labaBersih: number;
  autoValues: Record<string, number>;
}

export interface ComparativeNeracaColumn {
  year: number;
  // Aset - Kas
  kasInduk: number;
  kasRefilApar: number;
  kasPenjualanApar: number;
  kasSembako: number;
  kasSimpanPinjam: number;
  kasAtribut: number;
  totalKas: number;
  // Aset - Piutang
  piutangRefilApar: number;
  piutangPenjualanApar: number;
  piutangSembako: number;
  piutangSimpanPinjam: number;
  piutangAtribut: number;
  totalPiutang: number;
  // Aset - Persediaan
  persediaanRefilApar: number;
  persediaanPenjualanApar: number;
  persediaanSembako: number;
  persediaanSimpanPinjam: number;
  persediaanAtribut: number;
  totalPersediaan: number;
  // Aset - Peralatan & Perlengkapan
  peralatanRefilApar: number;
  peralatanPenjualanApar: number;
  peralatanSembako: number;
  peralatanSimpanPinjam: number;
  peralatanAtribut: number;
  inventarisLaptop: number;
  totalPeralatan: number;
  // Total Aset
  totalAktiva: number;
  // Kewajiban
  utangUsaha: number;
  simpananSukarelaModalKerja: number;
  simpananSukarelaSimpanPinjam: number;
  utangModalKerjaUnit: number;
  totalKewajiban: number;
  // Ekuitas
  simpananWajib: number;
  simpananPokok: number;
  labaPeriodeSebelumnya: number;
  labaTahunSebelumnya: number;
  pembagianLabaRat: number;
  labaDitahan: number;
  labaTahunBerjalan: number;
  totalEkuitas: number;
  // Total Pasiva
  totalKewajibanDanEkuitas: number;
  selisih: number;
  isBalanced: boolean;
  autoValues: Record<string, number>;
}

export interface ComparativeFinancialStatements {
  year: number;
  prevYear: number;
  labaRugi: {
    current: ComparativeLabaRugiColumn;
    previous: ComparativeLabaRugiColumn;
  };
  neraca: {
    current: ComparativeNeracaColumn;
    previous: ComparativeNeracaColumn;
  };
}

function parseDateYear(dateStr?: string): number | null {
  if (!dateStr) return null;
  const isoMatch = String(dateStr).trim().match(/^(\d{4})/);
  if (isoMatch) {
    return parseInt(isoMatch[1], 10);
  }
  const parsed = new Date(dateStr);
  if (!isNaN(parsed.getTime())) {
    return parsed.getFullYear();
  }
  return null;
}

export interface KasIndukBreakdownItem {
  id: string;
  date: string;
  referenceId: string;
  description: string;
  category: string;
  accountLabel: string;
  source: 'cash_flow' | 'repayment';
  type: 'masuk' | 'keluar';
  amount: number;
  signedAmount: number;
}

export interface KasIndukBreakdown {
  items: KasIndukBreakdownItem[];
  totalMasuk: number;
  totalKeluar: number;
  cashFlowNet: number;
  unloggedRepaymentsNet: number;
  total: number;
}

export function getKasIndukBreakdownForYear(
  targetYear: number,
  cashFlow: CashFlowRecord[],
  repayments: LoanRepayment[]
): KasIndukBreakdown {
  const items: KasIndukBreakdownItem[] = [];
  let totalMasuk = 0;
  let totalKeluar = 0;
  let cashFlowNet = 0;
  let unloggedRepaymentsNet = 0;

  for (const cf of cashFlow) {
    if (cf.category === 'biaya_admin' || cf.targetAccount === 'kas_operasional_sp') continue;
    const cfYear = parseDateYear(cf.date);
    if (targetYear >= 2026 && cfYear !== null && cfYear < 2026 && cf.category !== 'saldo_awal') continue;
    if (cfYear !== null && cfYear > targetYear) continue;
    const amount = Number(cf.amount) || 0;
    const signedAmount = cf.type === 'masuk' ? amount : -amount;
    if (cf.type === 'masuk') totalMasuk += amount;
    else totalKeluar += amount;
    cashFlowNet += signedAmount;

    items.push({
      id: cf.id,
      date: cf.date,
      referenceId: cf.referenceId || cf.id,
      description: cf.description || '-',
      category: cf.category || 'operasional',
      accountLabel: cf.targetAccount === 'kas_bank' ? 'Kas Bank' : 'Kas Fisik',
      source: 'cash_flow',
      type: cf.type,
      amount,
      signedAmount,
    });
  }

  for (const r of repayments) {
    const rYear = parseDateYear(r.date);
    if (targetYear >= 2026 && rYear !== null && rYear < 2026) continue;
    if (rYear !== null && rYear > targetYear) continue;
    const alreadyLogged = cashFlow.some((cf) => cf.referenceId === r.id);
    if (!alreadyLogged) {
      const amount = Number(r.totalPaid) || 0;
      totalMasuk += amount;
      unloggedRepaymentsNet += amount;
      items.push({
        id: r.id,
        date: r.date,
        referenceId: r.loanId || r.id,
        description: `Angsuran #${r.installmentNo} - ${r.memberName} (belum tercatat di Buku Kas)`,
        category: 'angsuran',
        accountLabel: 'Kas Fisik',
        source: 'repayment',
        type: 'masuk',
        amount,
        signedAmount: amount,
      });
    }
  }

  items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return {
    items,
    totalMasuk,
    totalKeluar,
    cashFlowNet,
    unloggedRepaymentsNet,
    total: cashFlowNet + unloggedRepaymentsNet,
  };
}

function normalizeUnitBucket(tx: BusinessUnitTransaction): 'refil_apar' | 'penjualan_apar' | 'sembako' | 'atribut' | null {
  const raw = (tx.unitKey || tx.unitId || '').toLowerCase().trim();
  if (raw === 'apar' || raw === 'apar_refill') return 'refil_apar';
  if (raw === 'alat_kebakaran' || raw === 'apar_sales') return 'penjualan_apar';
  if (raw === 'sembako') return 'sembako';
  if (raw === 'atribut') return 'atribut';
  return null;
}

// Angka resmi Laporan Keuangan Koperasi Brama Jaya Sejahtera Tahun Buku 2024 & 2025 (lampiran RAT)
export const HISTORICAL_LABA_RUGI_BASELINES: Record<number, Partial<Record<ComparativeAccountKey, number>>> = {
  2024: {
    pendapatanRefilApar: 137906000,
    pendapatanPenjualanApar: 88614000,
    pendapatanSembako: 6955000,
    pendapatanSimpanPinjam: 26836000,
    pendapatanAtribut: 13990500, // Data historis 2024
    biayaRefilApar: 84439000,
    biayaPenjualanApar: 73229000,
    biayaSembako: 1385000,
    biayaSimpanPinjam: 7900000,
    biayaAtribut: 13632500, // Data historis 2024
    biayaDiLuarUsaha: 0,
  },
  2025: {
    pendapatanRefilApar: 132690000,
    pendapatanPenjualanApar: 17850000,
    pendapatanSembako: 11266250,
    pendapatanSimpanPinjam: 78305100,
    pendapatanAtribut: 0,
    biayaRefilApar: 95912000,
    biayaPenjualanApar: 16990000,
    biayaSembako: 8986500,
    biayaSimpanPinjam: 28950000,
    biayaAtribut: 0,
    biayaDiLuarUsaha: 0,
  },
};

export const HISTORICAL_NERACA_BASELINES: Record<number, Partial<Record<ComparativeAccountKey, number>>> = {
  2024: {
    kasInduk: 115441700,
    kasRefilApar: 43836000,
    kasPenjualanApar: 2750000,
    kasSembako: 11920000,
    kasSimpanPinjam: 65598000,
    kasAtribut: 720500,
    piutangRefilApar: 0,
    piutangPenjualanApar: 0,
    piutangSembako: 0,
    piutangSimpanPinjam: 302838000,
    piutangAtribut: 1607500,
    persediaanRefilApar: 15918002,
    persediaanPenjualanApar: 6755000,
    persediaanSembako: 0,
    persediaanSimpanPinjam: 0,
    persediaanAtribut: 0,
    peralatanRefilApar: 0,
    peralatanPenjualanApar: 12084800,
    peralatanSembako: 0,
    peralatanSimpanPinjam: 0,
    peralatanAtribut: 0,
    inventarisLaptop: 0,
    utangUsaha: 0,
    simpananSukarelaModalKerja: 195000000,
    simpananSukarelaSimpanPinjam: 0,
    utangModalKerjaUnit: 9600000,
    simpananWajib: 220350000,
    simpananPokok: 40000000,
    labaPeriodeSebelumnya: 20803502, // Laba Rugi Usaha 2023
    labaTahunSebelumnya: 93716000,   // Laba Rugi Usaha 2024
    pembagianLabaRat: 0,
    labaDitahan: 0,
    labaTahunBerjalan: 0,
  },
  2025: {
    kasInduk: 88295000,
    kasRefilApar: 45425900,
    kasPenjualanApar: 5875000,
    kasSembako: 8629750,
    kasSimpanPinjam: 102310600,
    kasAtribut: 1431000,
    piutangRefilApar: 0,
    piutangPenjualanApar: 0,
    piutangSembako: 0,
    piutangSimpanPinjam: 706299500,
    piutangAtribut: 897000,
    persediaanRefilApar: 5866002,
    persediaanPenjualanApar: 4490000,
    persediaanSembako: 0,
    persediaanSimpanPinjam: 0,
    persediaanAtribut: 0,
    peralatanRefilApar: 0,
    peralatanPenjualanApar: 12084800,
    peralatanSembako: 0,
    peralatanSimpanPinjam: 0,
    peralatanAtribut: 0,
    inventarisLaptop: 0,
    utangUsaha: 0,
    simpananSukarelaModalKerja: 475000000,
    simpananSukarelaSimpanPinjam: 0,
    utangModalKerjaUnit: 9600000,
    simpananWajib: 339900000,
    simpananPokok: 40000000,
    labaPeriodeSebelumnya: 20803502, // Laba Rugi Usaha 2023
    labaTahunSebelumnya: 93716000,   // Laba Rugi Usaha 2024
    pembagianLabaRat: 86687800,      // Pembagian Laba 2023-2024
    labaDitahan: 27831702,           // 20.803.502 + 93.716.000 - 86.687.800
    labaTahunBerjalan: 89272850,     // Laba Rugi Usaha 2025
  },
};

function computeLabaRugiForYear(
  targetYear: number,
  repayments: LoanRepayment[],
  cashFlow: CashFlowRecord[],
  businessTransactions: BusinessUnitTransaction[],
  spCashMutations: SimpanPinjamCashMutation[],
  overrides: ComparativeYearOverrides = {}
): ComparativeLabaRugiColumn {
  const historical = HISTORICAL_LABA_RUGI_BASELINES[targetYear];

  let revRefilApar = 0;
  let revPenjualanApar = 0;
  let revSembako = 0;
  let revAtribut = 0;

  let costRefilApar = 0;
  let costPenjualanApar = 0;
  let costSembako = 0;
  let costAtribut = 0;

  let revSimpanPinjam = 0;
  let costSimpanPinjam = 0;
  let nonOperatingExpenses = 0;

  if (!historical || targetYear >= 2026) {
    for (const tx of businessTransactions) {
      const txYear = parseDateYear(tx.date);
      if (txYear !== targetYear) continue;
      const bucket = normalizeUnitBucket(tx);
      if (!bucket) continue;

      const amt = Number(tx.amount) || 0;
      const isRev = tx.type === 'pendapatan' || tx.type === 'penjualan';
      const isCost =
        tx.type === 'hpp' ||
        tx.type === 'hpp_beli_barang' ||
        tx.type === 'operasional' ||
        tx.type === 'beban_operasional';

      if (isRev) {
        if (bucket === 'refil_apar') revRefilApar += amt;
        else if (bucket === 'penjualan_apar') revPenjualanApar += amt;
        else if (bucket === 'sembako') revSembako += amt;
        else if (bucket === 'atribut') revAtribut += amt;
      } else if (isCost) {
        if (bucket === 'refil_apar') costRefilApar += amt;
        else if (bucket === 'penjualan_apar') costPenjualanApar += amt;
        else if (bucket === 'sembako') costSembako += amt;
        else if (bucket === 'atribut') costAtribut += amt;
      }
    }

    revSimpanPinjam = repayments
      .filter((r) => parseDateYear(r.date) === targetYear)
      .reduce((sum, r) => sum + (Number(r.interestAmount) || 0), 0);

    const spManualCost = spCashMutations
      .filter((m) => m.type === 'pengurangan' && parseDateYear(m.date) === targetYear)
      .reduce((sum, m) => sum + (Number(m.amount) || 0), 0);

    // Beban operasional SP yang dicatat langsung dari Kas Induk di Buku Mutasi Kas
    const spMainCashCost = cashFlow
      .filter(
        (cf) =>
          cf.type === 'keluar' &&
          cf.category === 'operasional_sp' &&
          cf.targetAccount !== 'kas_operasional_sp' &&
          parseDateYear(cf.date) === targetYear
      )
      .reduce((sum, cf) => sum + (Number(cf.amount) || 0), 0);

    costSimpanPinjam = spManualCost + spMainCashCost;

    const opKeluar = cashFlow
      .filter(
        (cf) =>
          cf.type === 'keluar' &&
          cf.category === 'operasional' &&
          !cf.referenceId?.startsWith('TRX-') &&
          cf.referenceId !== 'MODAL-PENDIRIAN-BJS' &&
          parseDateYear(cf.date) === targetYear
      )
      .reduce((sum, cf) => sum + (Number(cf.amount) || 0), 0);

    const opMasuk = cashFlow
      .filter(
        (cf) =>
          cf.type === 'masuk' &&
          (cf.category === 'operasional' || cf.category === 'unit_usaha') &&
          !cf.referenceId?.startsWith('TRX-') &&
          cf.referenceId !== 'MODAL-PENDIRIAN-BJS' &&
          parseDateYear(cf.date) === targetYear
      )
      .reduce((sum, cf) => sum + (Number(cf.amount) || 0), 0);

    nonOperatingExpenses = opKeluar - opMasuk;
  }

  const autoValues: Record<string, number> =
    historical && targetYear <= 2025
      ? {
          pendapatanRefilApar: historical.pendapatanRefilApar ?? 0,
          pendapatanPenjualanApar: historical.pendapatanPenjualanApar ?? 0,
          pendapatanSembako: historical.pendapatanSembako ?? 0,
          pendapatanSimpanPinjam: historical.pendapatanSimpanPinjam ?? 0,
          pendapatanAtribut: historical.pendapatanAtribut ?? 0,
          biayaRefilApar: historical.biayaRefilApar ?? 0,
          biayaPenjualanApar: historical.biayaPenjualanApar ?? 0,
          biayaSembako: historical.biayaSembako ?? 0,
          biayaSimpanPinjam: historical.biayaSimpanPinjam ?? 0,
          biayaAtribut: historical.biayaAtribut ?? 0,
          biayaDiLuarUsaha: historical.biayaDiLuarUsaha ?? 0,
        }
      : {
          pendapatanRefilApar: revRefilApar,
          pendapatanPenjualanApar: revPenjualanApar,
          pendapatanSembako: revSembako,
          pendapatanSimpanPinjam: revSimpanPinjam,
          pendapatanAtribut: revAtribut,
          biayaRefilApar: costRefilApar,
          biayaPenjualanApar: costPenjualanApar,
          biayaSembako: costSembako,
          biayaSimpanPinjam: costSimpanPinjam,
          biayaAtribut: costAtribut,
          biayaDiLuarUsaha: nonOperatingExpenses,
        };

  const pick = (key: ComparativeAccountKey): number =>
    overrides[key] !== undefined ? Number(overrides[key]) || 0 : autoValues[key] ?? 0;

  const pendapatanRefilApar = pick('pendapatanRefilApar');
  const pendapatanPenjualanApar = pick('pendapatanPenjualanApar');
  const pendapatanSembako = pick('pendapatanSembako');
  const pendapatanSimpanPinjam = pick('pendapatanSimpanPinjam');
  const pendapatanAtribut = pick('pendapatanAtribut');

  const totalPendapatan =
    pendapatanRefilApar +
    pendapatanPenjualanApar +
    pendapatanSembako +
    pendapatanSimpanPinjam +
    pendapatanAtribut;

  const biayaRefilApar = pick('biayaRefilApar');
  const biayaPenjualanApar = pick('biayaPenjualanApar');
  const biayaSembako = pick('biayaSembako');
  const biayaSimpanPinjam = pick('biayaSimpanPinjam');
  const biayaAtribut = pick('biayaAtribut');

  const totalBiayaUsaha =
    biayaRefilApar +
    biayaPenjualanApar +
    biayaSembako +
    biayaSimpanPinjam +
    biayaAtribut;

  const labaKotor = totalPendapatan - totalBiayaUsaha;
  const biayaDiLuarUsaha = pick('biayaDiLuarUsaha');
  const labaBersih = labaKotor - biayaDiLuarUsaha;

  return {
    year: targetYear,
    pendapatanRefilApar,
    pendapatanPenjualanApar,
    pendapatanSembako,
    pendapatanSimpanPinjam,
    pendapatanAtribut,
    totalPendapatan,
    biayaRefilApar,
    biayaPenjualanApar,
    biayaSembako,
    biayaSimpanPinjam,
    biayaAtribut,
    totalBiayaUsaha,
    labaKotor,
    biayaDiLuarUsaha,
    labaBersih,
    autoValues,
  };
}

function computeNeracaForYear(
  targetYear: number,
  isPrimaryYear: boolean,
  labaBersihTarget: number,
  labaBersihPrior: number,
  accumulatedRetained2026Plus: number,
  priorUnitNet2026Plus: {
    refilApar: number;
    penjualanApar: number;
    sembako: number;
    atribut: number;
  },
  lrTarget: ComparativeLabaRugiColumn,
  savings: SavingsTransaction[],
  loans: Loan[],
  repayments: LoanRepayment[],
  cashFlow: CashFlowRecord[],
  spCashMutations: SimpanPinjamCashMutation[],
  _summary: CooperativeSummary,
  overrides: ComparativeYearOverrides = {}
): ComparativeNeracaColumn {
  const historical = HISTORICAL_NERACA_BASELINES[targetYear];

  // Untuk tahun historis (<= 2025), gunakan angka resmi laporan RAT 2024/2025
  if (historical && targetYear <= 2025) {
    const autoValues: Record<string, number> = {
      kasInduk: historical.kasInduk ?? 0,
      kasRefilApar: historical.kasRefilApar ?? 0,
      kasPenjualanApar: historical.kasPenjualanApar ?? 0,
      kasSembako: historical.kasSembako ?? 0,
      kasSimpanPinjam: historical.kasSimpanPinjam ?? 0,
      kasAtribut: historical.kasAtribut ?? 0,
      piutangRefilApar: historical.piutangRefilApar ?? 0,
      piutangPenjualanApar: historical.piutangPenjualanApar ?? 0,
      piutangSembako: historical.piutangSembako ?? 0,
      piutangSimpanPinjam: historical.piutangSimpanPinjam ?? 0,
      piutangAtribut: historical.piutangAtribut ?? 0,
      persediaanRefilApar: historical.persediaanRefilApar ?? 0,
      persediaanPenjualanApar: historical.persediaanPenjualanApar ?? 0,
      persediaanSembako: historical.persediaanSembako ?? 0,
      persediaanSimpanPinjam: historical.persediaanSimpanPinjam ?? 0,
      persediaanAtribut: historical.persediaanAtribut ?? 0,
      peralatanRefilApar: historical.peralatanRefilApar ?? 0,
      peralatanPenjualanApar: historical.peralatanPenjualanApar ?? 0,
      peralatanSembako: historical.peralatanSembako ?? 0,
      peralatanSimpanPinjam: historical.peralatanSimpanPinjam ?? 0,
      peralatanAtribut: historical.peralatanAtribut ?? 0,
      inventarisLaptop: historical.inventarisLaptop ?? 0,
      utangUsaha: historical.utangUsaha ?? 0,
      simpananSukarelaModalKerja: historical.simpananSukarelaModalKerja ?? 0,
      simpananSukarelaSimpanPinjam: historical.simpananSukarelaSimpanPinjam ?? 0,
      utangModalKerjaUnit: historical.utangModalKerjaUnit ?? 0,
      simpananWajib: historical.simpananWajib ?? 0,
      simpananPokok: historical.simpananPokok ?? 0,
      // Jika 2025 tampil sebagai kolom komparatif di RAT 2026 (!isPrimaryYear),
      // tampilkan akumulasi laba ditahan s/d 2024 (27.831.702) dan Laba 2025 (89.272.850)
      labaPeriodeSebelumnya:
        targetYear === 2025 && !isPrimaryYear
          ? historical.labaDitahan ?? 0
          : historical.labaPeriodeSebelumnya ?? 0,
      labaTahunSebelumnya:
        targetYear === 2025 && !isPrimaryYear
          ? labaBersihTarget
          : historical.labaTahunSebelumnya ?? labaBersihPrior,
      pembagianLabaRat:
        targetYear === 2025 && !isPrimaryYear ? 0 : historical.pembagianLabaRat ?? 0,
      labaDitahan:
        targetYear === 2025 && !isPrimaryYear ? 0 : historical.labaDitahan ?? 0,
      labaTahunBerjalan:
        isPrimaryYear ? labaBersihTarget : 0,
    };

    const pick = (key: ComparativeAccountKey): number =>
      overrides[key] !== undefined ? Number(overrides[key]) || 0 : autoValues[key] ?? 0;

    const kasInduk = pick('kasInduk');
    const kasRefilApar = pick('kasRefilApar');
    const kasPenjualanApar = pick('kasPenjualanApar');
    const kasSembako = pick('kasSembako');
    const kasSimpanPinjam = pick('kasSimpanPinjam');
    const kasAtribut = pick('kasAtribut');
    const totalKas =
      kasInduk + kasRefilApar + kasPenjualanApar + kasSembako + kasSimpanPinjam + kasAtribut;

    const piutangRefilApar = pick('piutangRefilApar');
    const piutangPenjualanApar = pick('piutangPenjualanApar');
    const piutangSembako = pick('piutangSembako');
    const piutangSimpanPinjam = pick('piutangSimpanPinjam');
    const piutangAtribut = pick('piutangAtribut');
    const totalPiutang =
      piutangRefilApar + piutangPenjualanApar + piutangSembako + piutangSimpanPinjam + piutangAtribut;

    const persediaanRefilApar = pick('persediaanRefilApar');
    const persediaanPenjualanApar = pick('persediaanPenjualanApar');
    const persediaanSembako = pick('persediaanSembako');
    const persediaanSimpanPinjam = pick('persediaanSimpanPinjam');
    const persediaanAtribut = pick('persediaanAtribut');
    const totalPersediaan =
      persediaanRefilApar +
      persediaanPenjualanApar +
      persediaanSembako +
      persediaanSimpanPinjam +
      persediaanAtribut;

    const peralatanRefilApar = pick('peralatanRefilApar');
    const peralatanPenjualanApar = pick('peralatanPenjualanApar');
    const peralatanSembako = pick('peralatanSembako');
    const peralatanSimpanPinjam = pick('peralatanSimpanPinjam');
    const peralatanAtribut = pick('peralatanAtribut');
    const inventarisLaptop = pick('inventarisLaptop');
    const totalPeralatan =
      peralatanRefilApar +
      peralatanPenjualanApar +
      peralatanSembako +
      peralatanSimpanPinjam +
      peralatanAtribut +
      inventarisLaptop;

    const totalAktiva = totalKas + totalPiutang + totalPersediaan + totalPeralatan;

    const utangUsaha = pick('utangUsaha');
    const simpananSukarelaModalKerja = pick('simpananSukarelaModalKerja');
    const simpananSukarelaSimpanPinjam = pick('simpananSukarelaSimpanPinjam');
    const utangModalKerjaUnit = pick('utangModalKerjaUnit');
    const totalKewajiban =
      utangUsaha +
      simpananSukarelaModalKerja +
      simpananSukarelaSimpanPinjam +
      utangModalKerjaUnit;

    const simpananWajib = pick('simpananWajib');
    const simpananPokok = pick('simpananPokok');
    const labaPeriodeSebelumnya = pick('labaPeriodeSebelumnya');
    const labaTahunSebelumnya = pick('labaTahunSebelumnya');
    const pembagianLabaRat = pick('pembagianLabaRat');

    const hasExplicitLabaDitahan = overrides.labaDitahan !== undefined;
    const computedLabaDitahan =
      pembagianLabaRat !== 0
        ? labaPeriodeSebelumnya + labaTahunSebelumnya - pembagianLabaRat
        : 0;
    const labaDitahan = hasExplicitLabaDitahan
      ? Number(overrides.labaDitahan) || 0
      : computedLabaDitahan;
    const labaTahunBerjalan = pick('labaTahunBerjalan');

    const retainedComponent =
      hasExplicitLabaDitahan || pembagianLabaRat !== 0
        ? labaDitahan
        : labaPeriodeSebelumnya + labaTahunSebelumnya;

    const totalEkuitas =
      simpananWajib + simpananPokok + retainedComponent + labaTahunBerjalan;

    const totalKewajibanDanEkuitas = totalKewajiban + totalEkuitas;
    const selisih = totalAktiva - totalKewajibanDanEkuitas;

    return {
      year: targetYear,
      kasInduk,
      kasRefilApar,
      kasPenjualanApar,
      kasSembako,
      kasSimpanPinjam,
      kasAtribut,
      totalKas,
      piutangRefilApar,
      piutangPenjualanApar,
      piutangSembako,
      piutangSimpanPinjam,
      piutangAtribut,
      totalPiutang,
      persediaanRefilApar,
      persediaanPenjualanApar,
      persediaanSembako,
      persediaanSimpanPinjam,
      persediaanAtribut,
      totalPersediaan,
      peralatanRefilApar,
      peralatanPenjualanApar,
      peralatanSembako,
      peralatanSimpanPinjam,
      peralatanAtribut,
      inventarisLaptop,
      totalPeralatan,
      totalAktiva,
      utangUsaha,
      simpananSukarelaModalKerja,
      simpananSukarelaSimpanPinjam,
      utangModalKerjaUnit,
      totalKewajiban,
      simpananWajib,
      simpananPokok,
      labaPeriodeSebelumnya,
      labaTahunSebelumnya,
      pembagianLabaRat,
      labaDitahan,
      labaTahunBerjalan,
      totalEkuitas,
      totalKewajibanDanEkuitas,
      selisih,
      isBalanced: Math.abs(selisih) === 0,
      autoValues,
    };
  }

  // Untuk Tahun Buku >= 2026: murni membaca data transaksi aktual mulai tahun 2026 s/d targetYear
  // (konsisten di sisi Aset, Kewajiban, maupun Ekuitas agar Neraca dimulai bersih dan seimbang).
  const kasIndukAuto = getKasIndukBreakdownForYear(targetYear, cashFlow, repayments).total;

  // Kas 4 Unit Usaha Dagang/Jasa = akumulasi hasil bersih unit usaha 2026..targetYear
  const kasRefilAparAuto =
    priorUnitNet2026Plus.refilApar + (lrTarget.pendapatanRefilApar - lrTarget.biayaRefilApar);
  const kasPenjualanAparAuto =
    priorUnitNet2026Plus.penjualanApar + (lrTarget.pendapatanPenjualanApar - lrTarget.biayaPenjualanApar);
  const kasSembakoAuto =
    priorUnitNet2026Plus.sembako + (lrTarget.pendapatanSembako - lrTarget.biayaSembako);
  const kasAtributAuto =
    priorUnitNet2026Plus.atribut + (lrTarget.pendapatanAtribut - lrTarget.biayaAtribut);

  // Kas Unit Simpan Pinjam = akumulasi mutasi kas SP mulai 2026 s/d targetYear
  const kasSimpanPinjamAuto = spCashMutations
    .filter((m) => {
      const mYear = parseDateYear(m.date);
      return mYear === null || (mYear >= 2026 && mYear <= targetYear);
    })
    .reduce(
      (sum, m) => sum + (m.type === 'penambahan' ? Number(m.amount) || 0 : -(Number(m.amount) || 0)),
      0
    );

  // Piutang Simpan Pinjam = sisa pokok pinjaman aktif mulai 2026 s/d targetYear
  let piutangSimpanPinjamAuto = 0;
  for (const loan of loans) {
    if (loan.status !== 'aktif' && loan.status !== 'dicairkan') continue;
    const loanYear = parseDateYear(loan.disbursedDate || loan.startDate);
    if (loanYear !== null && (loanYear < 2026 || loanYear > targetYear)) continue;
    piutangSimpanPinjamAuto += calculateLoanRemaining(loan).remainingPrincipal;
  }

  // Simpanan mulai 2026 s/d targetYear (tidak menarik saldo historis 2023-2025 yang sudah tercatat di RAT 2025)
  let wajibAuto = 0;
  let pokokAuto = 0;
  let berjangkaAuto = 0;
  for (const tx of savings) {
    if ((tx.type as string) === 'sukarela') continue;
    if (tx.type === 'berjangka' && tx.statusBerjangka === 'dibatalkan') continue;
    const txYear = parseDateYear(tx.date);
    if (txYear === null || txYear < 2026 || txYear > targetYear) continue;

    const sign = tx.txType === 'tarik' || (tx.txType as string) === 'penarikan' ? -1 : 1;
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'wajib') wajibAuto += sign * amt;
    else if (tx.type === 'pokok') pokokAuto += sign * amt;
    else if (tx.type === 'berjangka') {
      const completedYear = tx.completedDate ? parseDateYear(tx.completedDate) : null;
      const completedInOrBeforeTarget =
        tx.statusBerjangka === 'selesai' && (completedYear === null || completedYear <= targetYear);
      if (!completedInOrBeforeTarget) {
        berjangkaAuto += sign * amt;
      }
    }
  }
  wajibAuto = Math.max(0, wajibAuto);
  pokokAuto = Math.max(0, pokokAuto);
  berjangkaAuto = Math.max(0, berjangkaAuto);

  const autoValues: Record<string, number> = {
    kasInduk: kasIndukAuto,
    kasRefilApar: kasRefilAparAuto,
    kasPenjualanApar: kasPenjualanAparAuto,
    kasSembako: kasSembakoAuto,
    kasSimpanPinjam: kasSimpanPinjamAuto,
    kasAtribut: kasAtributAuto,
    piutangRefilApar: 0,
    piutangPenjualanApar: 0,
    piutangSembako: 0,
    piutangSimpanPinjam: piutangSimpanPinjamAuto,
    piutangAtribut: 0,
    persediaanRefilApar: 0,
    persediaanPenjualanApar: 0,
    persediaanSembako: 0,
    persediaanSimpanPinjam: 0,
    persediaanAtribut: 0,
    peralatanRefilApar: 0,
    peralatanPenjualanApar: 0,
    peralatanSembako: 0,
    peralatanSimpanPinjam: 0,
    peralatanAtribut: 0,
    inventarisLaptop: 0,
    utangUsaha: 0,
    simpananSukarelaModalKerja: berjangkaAuto,
    simpananSukarelaSimpanPinjam: 0,
    utangModalKerjaUnit: 0,
    simpananWajib: wajibAuto,
    simpananPokok: pokokAuto,
    labaPeriodeSebelumnya: accumulatedRetained2026Plus,
    labaTahunSebelumnya: targetYear === 2026 ? 0 : isPrimaryYear ? labaBersihPrior : labaBersihTarget,
    pembagianLabaRat: 0,
    labaDitahan: 0,
    labaTahunBerjalan: isPrimaryYear ? labaBersihTarget : 0,
  };

  const pick = (key: ComparativeAccountKey): number =>
    overrides[key] !== undefined ? Number(overrides[key]) || 0 : autoValues[key] ?? 0;

  // Aset - Kas
  const kasInduk = pick('kasInduk');
  const kasRefilApar = pick('kasRefilApar');
  const kasPenjualanApar = pick('kasPenjualanApar');
  const kasSembako = pick('kasSembako');
  const kasSimpanPinjam = pick('kasSimpanPinjam');
  const kasAtribut = pick('kasAtribut');
  const totalKas =
    kasInduk + kasRefilApar + kasPenjualanApar + kasSembako + kasSimpanPinjam + kasAtribut;

  // Aset - Piutang
  const piutangRefilApar = pick('piutangRefilApar');
  const piutangPenjualanApar = pick('piutangPenjualanApar');
  const piutangSembako = pick('piutangSembako');
  const piutangSimpanPinjam = pick('piutangSimpanPinjam');
  const piutangAtribut = pick('piutangAtribut');
  const totalPiutang =
    piutangRefilApar + piutangPenjualanApar + piutangSembako + piutangSimpanPinjam + piutangAtribut;

  // Aset - Persediaan
  const persediaanRefilApar = pick('persediaanRefilApar');
  const persediaanPenjualanApar = pick('persediaanPenjualanApar');
  const persediaanSembako = pick('persediaanSembako');
  const persediaanSimpanPinjam = pick('persediaanSimpanPinjam');
  const persediaanAtribut = pick('persediaanAtribut');
  const totalPersediaan =
    persediaanRefilApar +
    persediaanPenjualanApar +
    persediaanSembako +
    persediaanSimpanPinjam +
    persediaanAtribut;

  // Aset - Peralatan dan Perlengkapan
  const peralatanRefilApar = pick('peralatanRefilApar');
  const peralatanPenjualanApar = pick('peralatanPenjualanApar');
  const peralatanSembako = pick('peralatanSembako');
  const peralatanSimpanPinjam = pick('peralatanSimpanPinjam');
  const peralatanAtribut = pick('peralatanAtribut');
  const inventarisLaptop = pick('inventarisLaptop');
  const totalPeralatan =
    peralatanRefilApar +
    peralatanPenjualanApar +
    peralatanSembako +
    peralatanSimpanPinjam +
    peralatanAtribut +
    inventarisLaptop;

  const totalAktiva = totalKas + totalPiutang + totalPersediaan + totalPeralatan;

  // Kewajiban
  const utangUsaha = pick('utangUsaha');
  const simpananSukarelaModalKerja = pick('simpananSukarelaModalKerja');
  const simpananSukarelaSimpanPinjam = pick('simpananSukarelaSimpanPinjam');
  const utangModalKerjaUnit = pick('utangModalKerjaUnit');
  const totalKewajiban =
    utangUsaha +
    simpananSukarelaModalKerja +
    simpananSukarelaSimpanPinjam +
    utangModalKerjaUnit;

  // Ekuitas
  const simpananWajib = pick('simpananWajib');
  const simpananPokok = pick('simpananPokok');
  const labaPeriodeSebelumnya = pick('labaPeriodeSebelumnya');
  const labaTahunSebelumnya = pick('labaTahunSebelumnya');
  const pembagianLabaRat = pick('pembagianLabaRat');

  const hasExplicitLabaDitahan = overrides.labaDitahan !== undefined;
  const computedLabaDitahan =
    pembagianLabaRat !== 0
      ? labaPeriodeSebelumnya + labaTahunSebelumnya - pembagianLabaRat
      : 0;
  const labaDitahan = hasExplicitLabaDitahan
    ? Number(overrides.labaDitahan) || 0
    : computedLabaDitahan;

  autoValues.labaDitahan = computedLabaDitahan;

  const labaTahunBerjalan = pick('labaTahunBerjalan');

  const retainedComponent =
    hasExplicitLabaDitahan || pembagianLabaRat !== 0
      ? labaDitahan
      : labaPeriodeSebelumnya + labaTahunSebelumnya;

  const totalEkuitas =
    simpananWajib + simpananPokok + retainedComponent + labaTahunBerjalan;

  const totalKewajibanDanEkuitas = totalKewajiban + totalEkuitas;
  const selisih = totalAktiva - totalKewajibanDanEkuitas;

  return {
    year: targetYear,
    kasInduk,
    kasRefilApar,
    kasPenjualanApar,
    kasSembako,
    kasSimpanPinjam,
    kasAtribut,
    totalKas,
    piutangRefilApar,
    piutangPenjualanApar,
    piutangSembako,
    piutangSimpanPinjam,
    piutangAtribut,
    totalPiutang,
    persediaanRefilApar,
    persediaanPenjualanApar,
    persediaanSembako,
    persediaanSimpanPinjam,
    persediaanAtribut,
    totalPersediaan,
    peralatanRefilApar,
    peralatanPenjualanApar,
    peralatanSembako,
    peralatanSimpanPinjam,
    peralatanAtribut,
    inventarisLaptop,
    totalPeralatan,
    totalAktiva,
    utangUsaha,
    simpananSukarelaModalKerja,
    simpananSukarelaSimpanPinjam,
    utangModalKerjaUnit,
    totalKewajiban,
    simpananWajib,
    simpananPokok,
    labaPeriodeSebelumnya,
    labaTahunSebelumnya,
    pembagianLabaRat,
    labaDitahan,
    labaTahunBerjalan,
    totalEkuitas,
    totalKewajibanDanEkuitas,
    selisih,
    isBalanced: Math.abs(selisih) === 0,
    autoValues,
  };
}

export function computeComparativeStatements(params: {
  year: number;
  savings: SavingsTransaction[];
  loans: Loan[];
  repayments: LoanRepayment[];
  cashFlow: CashFlowRecord[];
  businessTransactions: BusinessUnitTransaction[];
  spCashMutations: SimpanPinjamCashMutation[];
  summary: CooperativeSummary;
  overridesByYear: ComparativeOverridesByYear;
}): ComparativeFinancialStatements {
  const {
    year,
    savings,
    loans,
    repayments,
    cashFlow,
    businessTransactions,
    spCashMutations,
    summary,
    overridesByYear,
  } = params;
  const prevYear = year - 1;

  const lrPrevious = computeLabaRugiForYear(
    prevYear,
    repayments,
    cashFlow,
    businessTransactions,
    spCashMutations,
    overridesByYear[prevYear] || {}
  );

  const lrCurrent = computeLabaRugiForYear(
    year,
    repayments,
    cashFlow,
    businessTransactions,
    spCashMutations,
    overridesByYear[year] || {}
  );

  const sum2026PlusBefore = (endExclusiveYear: number) => {
    let retained = 0;
    const unitNet = { refilApar: 0, penjualanApar: 0, sembako: 0, atribut: 0 };
    for (let y = 2026; y < endExclusiveYear; y++) {
      const lrY = computeLabaRugiForYear(
        y,
        repayments,
        cashFlow,
        businessTransactions,
        spCashMutations,
        overridesByYear[y] || {}
      );
      if (y < endExclusiveYear - 1) {
        retained += lrY.labaBersih;
      }
      unitNet.refilApar += lrY.pendapatanRefilApar - lrY.biayaRefilApar;
      unitNet.penjualanApar += lrY.pendapatanPenjualanApar - lrY.biayaPenjualanApar;
      unitNet.sembako += lrY.pendapatanSembako - lrY.biayaSembako;
      unitNet.atribut += lrY.pendapatanAtribut - lrY.biayaAtribut;
    }
    return { retained, unitNet };
  };

  const prevAcc = sum2026PlusBefore(prevYear);
  const curAcc = sum2026PlusBefore(year);

  const neracaPrevious = computeNeracaForYear(
    prevYear,
    false,
    lrPrevious.labaBersih,
    0,
    prevAcc.retained,
    prevAcc.unitNet,
    lrPrevious,
    savings,
    loans,
    repayments,
    cashFlow,
    spCashMutations,
    summary,
    overridesByYear[prevYear] || {}
  );

  const neracaCurrent = computeNeracaForYear(
    year,
    true,
    lrCurrent.labaBersih,
    lrPrevious.labaBersih,
    curAcc.retained,
    curAcc.unitNet,
    lrCurrent,
    savings,
    loans,
    repayments,
    cashFlow,
    spCashMutations,
    summary,
    overridesByYear[year] || {}
  );

  return {
    year,
    prevYear,
    labaRugi: {
      current: lrCurrent,
      previous: lrPrevious,
    },
    neraca: {
      current: neracaCurrent,
      previous: neracaPrevious,
    },
  };
}
