import {
  Member,
  SavingsTransaction,
  LoanRepayment,
  CooperativeSummary,
} from '../types';
import { calculateMemberSavings } from '../utils/storage';

export interface ShuCalculationSummary {
  totalRevenue: number;
  totalExpenses: number;
  netShu: number;
  hasOperationalActivity: boolean;
  alokasiShuAnggotaTotal: number;
  cadanganModal: number;
  danaPengurus: number;
  danaPengawas: number;
  danaSosial: number;
  danaPendidikan: number;
  danaPembangunanKerja: number;
}

export interface MemberShuDetail {
  memberId: string;
  name: string;
  job: string;
  status: string;
  simpananPokokWajib: number;
  bungaPinjaman: number;
  jasaUsaha: number;
  jasaSimpanan: number;
  jasaPinjaman: number;
  totalShu: number;
}

/**
 * Persentase resmi pembagian SHU Koperasi Brama Jaya Sejahtera (sesuai ART & skema RAT).
 * Total wajib tepat 100%.
 */
export const OFFICIAL_SHU_DIST_PERCENTAGES = {
  anggota: 48.0,
  cadanganModal: 30.5,
  pengurus: 11.0,
  pengawas: 4.0,
  sosial: 3.0,
  pendidikan: 2.5,
  pembangunanKerja: 1.0,
} as const;

/**
 * Proporsi resmi komponen SHU untuk Anggota (total = 100%).
 */
export const OFFICIAL_MEMBER_SHU_PORTIONS = {
  jasaUsaha: 90,
  jasaSimpanan: 5,
  jasaPinjaman: 5,
} as const;

function normalizeZero(val: number): number {
  return Object.is(val, -0) || val === 0 ? 0 : val;
}

export interface ShuSimulationResult {
  simulatedNetShu: number;
  alokasiShuAnggotaTotal: number; // 48,0%
  cadanganModal: number;          // 30,5%
  danaPengurus: number;           // 11,0%
  danaPengawas: number;           // 4,0%
  danaSosial: number;             // 3,0%
  danaPendidikan: number;         // 2,5%
  danaPembangunanKerja: number;   // 1,0%
  totalAlokasi: number;           // 100%
  poolJasaUsaha90: number;        // 90% dari 48% (43,2% total)
  poolJasaSimpanan5: number;      // 5% dari 48% (2,4% total)
  poolJasaPinjaman5: number;      // 5% dari 48% (2,4% total)
}

/**
 * Menghitung simulasi skenario (What-If) pembagian SHU Koperasi.
 * Menggunakan persentase dan aturan alokasi ART yang 100% identik dengan calculateCooperativeShu
 * (Single Source of Truth), tanpa mengubah data riil ataupun database.
 */
export function calculateShuSimulation(simulatedNetShu: number): ShuSimulationResult {
  const safeShu = Math.max(0, Number(simulatedNetShu) || 0);
  const pct = OFFICIAL_SHU_DIST_PERCENTAGES;

  const alokasiShuAnggotaTotal = Math.round(safeShu * (pct.anggota / 100));
  const cadanganModal = Math.round(safeShu * (pct.cadanganModal / 100));
  const danaPengurus = Math.round(safeShu * (pct.pengurus / 100));
  const danaPengawas = Math.round(safeShu * (pct.pengawas / 100));
  const danaSosial = Math.round(safeShu * (pct.sosial / 100));
  const danaPendidikan = Math.round(safeShu * (pct.pendidikan / 100));
  const danaPembangunanKerja = Math.round(safeShu * (pct.pembangunanKerja / 100));

  const totalAlokasi =
    alokasiShuAnggotaTotal +
    cadanganModal +
    danaPengurus +
    danaPengawas +
    danaSosial +
    danaPendidikan +
    danaPembangunanKerja;

  const poolJasaUsaha90 = Math.round(alokasiShuAnggotaTotal * (OFFICIAL_MEMBER_SHU_PORTIONS.jasaUsaha / 100));
  const poolJasaSimpanan5 = Math.round(alokasiShuAnggotaTotal * (OFFICIAL_MEMBER_SHU_PORTIONS.jasaSimpanan / 100));
  const poolJasaPinjaman5 = Math.round(alokasiShuAnggotaTotal * (OFFICIAL_MEMBER_SHU_PORTIONS.jasaPinjaman / 100));

  return {
    simulatedNetShu: safeShu,
    alokasiShuAnggotaTotal,
    cadanganModal,
    danaPengurus,
    danaPengawas,
    danaSosial,
    danaPendidikan,
    danaPembangunanKerja,
    totalAlokasi,
    poolJasaUsaha90,
    poolJasaSimpanan5,
    poolJasaPinjaman5,
  };
}

/**
 * Menghitung Sisa Hasil Usaha (SHU) Koperasi secara objektif dan jujur
 * berdasarkan aktivitas ekonomi riil yang tercatat di database:
 *
 * SHU Bersih = Pendapatan Riil - Beban Riil
 * di mana:
 * - Pendapatan Riil = Laba Bersih Unit Usaha + Pendapatan Jasa/Bunga Pinjaman
 * - Beban Riil = Beban Operasional Koperasi (dari buku kas)
 *
 * PRINSIP KERAS:
 * - Tidak menggunakan angka balancing/plug untuk menyeimbangkan neraca.
 * - Tidak memasukkan simpanan pokok, simpanan wajib, atau simpanan berjangka sebagai pendapatan.
 * - Tidak menggunakan Math.max(0, ...) agar jika terjadi rugi riil, nilainya tetap tercermin secara transparan.
 * - Jika belum ada aktivitas ekonomi riil, SHU Bersih adalah Rp 0.
 */
export function calculateCooperativeShu(
  summary: CooperativeSummary,
  repayments: LoanRepayment[] = []
): ShuCalculationSummary {
  // 1. Pendapatan Riil:
  const labaUnitUsaha = Number(summary.totalBusinessProfit) || 0;

  let pendapatanJasa = Number(summary.totalInterestEarned) || 0;
  if (pendapatanJasa === 0 && repayments.length > 0) {
    pendapatanJasa = repayments.reduce((sum, r) => sum + (Number(r.interestAmount) || 0), 0);
  }

  const totalRevenue = labaUnitUsaha + pendapatanJasa;

  // 2. Beban Riil:
  const totalExpenses = Number(summary.totalExpenses) || 0;

  // 3. SHU Bersih Riil:
  // Tanpa Math.max(0, ...) agar mencerminkan kondisi riil (surplus, nihil, atau defisit).
  const netShu = totalRevenue - totalExpenses;

  // Indikator keberadaan aktivitas transaksi riil
  const hasOperationalActivity = totalRevenue > 0 || totalExpenses > 0;

  // 4. Pembagian SHU (hanya jika ada surplus usaha riil netShu > 0 sesuai UU Perkoperasian):
  const distributableShu = netShu > 0 ? netShu : 0;

  const pct = OFFICIAL_SHU_DIST_PERCENTAGES;
  const alokasiShuAnggotaTotal = Math.round(distributableShu * (pct.anggota / 100));
  const cadanganModal = Math.round(distributableShu * (pct.cadanganModal / 100));
  const danaPengurus = Math.round(distributableShu * (pct.pengurus / 100));
  const danaPengawas = Math.round(distributableShu * (pct.pengawas / 100));
  const danaSosial = Math.round(distributableShu * (pct.sosial / 100));
  const danaPendidikan = Math.round(distributableShu * (pct.pendidikan / 100));
  const danaPembangunanKerja = Math.round(distributableShu * (pct.pembangunanKerja / 100));

  return {
    totalRevenue,
    totalExpenses,
    netShu,
    hasOperationalActivity,
    alokasiShuAnggotaTotal,
    cadanganModal,
    danaPengurus,
    danaPengawas,
    danaSosial,
    danaPendidikan,
    danaPembangunanKerja,
  };
}

function getTransactionYear(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const match = String(dateStr).trim().match(/^(\d{4})/);
  if (match) return parseInt(match[1], 10);
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getFullYear();
}

/**
 * Pembagian pool secara proporsional menggunakan metode Largest Remainder (Hamilton)
 * agar total pembagian seluruh anggota persis sama dengan nominal pool (selisih Rp 0).
 */
function allocateExactPool(pool: number, weights: number[]): number[] {
  const safePool = Math.max(0, Math.round(pool));
  if (safePool === 0 || weights.length === 0) return weights.map(() => 0);

  const totalWeight = weights.reduce((sum, w) => sum + Math.max(0, w), 0);
  if (totalWeight <= 0) return weights.map(() => 0);

  const shares = weights.map((w, idx) => {
    const safeW = Math.max(0, w);
    const exact = (safeW / totalWeight) * safePool;
    const floorVal = Math.floor(exact);
    return {
      idx,
      floorVal,
      remainder: safeW > 0 ? exact - floorVal : -1,
    };
  });

  const allocatedSum = shares.reduce((sum, s) => sum + s.floorVal, 0);
  const remaining = safePool - allocatedSum;

  const sortedByRem = [...shares]
    .filter((s) => s.remainder >= 0)
    .sort((a, b) => (b.remainder - a.remainder) || (a.idx - b.idx));

  const result = shares.map((s) => s.floorVal);
  for (let i = 0; i < remaining && i < sortedByRem.length; i++) {
    result[sortedByRem[i].idx] += 1;
  }
  return result;
}

/**
 * Menghitung rincian pembagian SHU per anggota secara proporsional.
 * Total seluruh SHU anggota dijamin persis sama dengan `alokasiShuAnggotaTotal`.
 * Jika `ratYear` diberikan:
 * - Basis Simpanan Pokok & Wajib hanya menghitung transaksi simpanan pada tahun buku berjalan (`=== ratYear`)
 * - Basis Bunga Pinjaman membaca angsuran bunga pinjaman pada tahun RAT (`=== ratYear`)
 */
export function calculateMembersShuDetails(
  members: Member[],
  savings: SavingsTransaction[],
  repayments: LoanRepayment[],
  alokasiShuAnggotaTotal: number,
  ratYear?: number
): MemberShuDetail[] {
  // ATURAN BISNIS: Anggota dengan status 'keluar' TIDAK BOLEH muncul sebagai penerima SHU
  // dan TIDAK BOLEH dialokasikan bagian SHU apapun.
  const eligibleMembers = members.filter((m) => m.status !== 'keluar');

  const scopedSavings = ratYear
    ? savings.filter((s) => getTransactionYear(s.date) === ratYear)
    : savings;

  const scopedRepayments = ratYear
    ? repayments.filter((r) => getTransactionYear(r.date) === ratYear)
    : repayments;

  const safeTotalAnggotaPool = Math.max(0, Math.round(alokasiShuAnggotaTotal));

  // Jika tidak ada SHU yang dapat dibikan, kembalikan nilai 0 hanya untuk anggota yang berhak (bukan 'keluar')
  if (safeTotalAnggotaPool <= 0 || eligibleMembers.length === 0) {
    return eligibleMembers.map((m) => {
      const s = calculateMemberSavings(m.id, scopedSavings);
      const memberBunga = scopedRepayments
        .filter((r) => r.memberId === m.id)
        .reduce((sum, r) => sum + (Number(r.interestAmount) || 0), 0);

      return {
        memberId: m.id,
        name: m.name,
        job: m.job,
        status: m.status,
        simpananPokokWajib: s.pokok + s.wajib,
        bungaPinjaman: memberBunga,
        jasaUsaha: 0,
        jasaSimpanan: 0,
        jasaPinjaman: 0,
        totalShu: 0,
      };
    });
  }

  // Hitung basis Simpanan Pokok & Wajib seluruh anggota penerima SHU
  let grandTotalSimpananPokokWajib = 0;
  const memberSavingsList = eligibleMembers.map((m) => {
    const s = calculateMemberSavings(m.id, scopedSavings);
    const pokokWajib = s.pokok + s.wajib;
    grandTotalSimpananPokokWajib += pokokWajib;
    return pokokWajib;
  });

  // Hitung basis Bunga Pinjaman tahun RAT seluruh anggota penerima SHU
  let grandTotalBungaPinjaman = 0;
  const memberInterestMap: Record<string, number> = {};
  const eligibleMemberIdSet = new Set(eligibleMembers.map((m) => m.id));
  scopedRepayments.forEach((r) => {
    if (eligibleMemberIdSet.has(r.memberId)) {
      const amt = Number(r.interestAmount) || 0;
      memberInterestMap[r.memberId] = (memberInterestMap[r.memberId] || 0) + amt;
      grandTotalBungaPinjaman += amt;
    }
  });
  const memberBungaList = eligibleMembers.map((m) => memberInterestMap[m.id] || 0);

  // Alokasi 90% Jasa Usaha, 5% Jasa Simpanan, 5% Jasa Pinjaman.
  // Jika belum ada basis bunga pinjaman atau simpanan pada tahun RAT (total = 0),
  // porsi pool yang tidak terpakai digabung ke Jasa Usaha agar 100% hak anggota terdistribusi.
  const targetPoolSimpanan5 = Math.round(safeTotalAnggotaPool * 0.05);
  const targetPoolPinjaman5 = Math.round(safeTotalAnggotaPool * 0.05);

  const effectivePoolSimpanan = grandTotalSimpananPokokWajib > 0 ? targetPoolSimpanan5 : 0;
  const effectivePoolPinjaman = grandTotalBungaPinjaman > 0 ? targetPoolPinjaman5 : 0;
  const effectivePoolUsaha = safeTotalAnggotaPool - effectivePoolSimpanan - effectivePoolPinjaman;

  const hasAktifPasif = eligibleMembers.some((m) => m.status === 'aktif' || m.status === 'pasif');
  const usahaWeights = eligibleMembers.map((m) =>
    hasAktifPasif ? (m.status === 'aktif' || m.status === 'pasif' ? 1 : 0) : 1
  );

  const jasaUsahaAlloc = allocateExactPool(effectivePoolUsaha, usahaWeights);
  const jasaSimpananAlloc = allocateExactPool(effectivePoolSimpanan, memberSavingsList);
  const jasaPinjamanAlloc = allocateExactPool(effectivePoolPinjaman, memberBungaList);

  return eligibleMembers.map((m, idx) => {
    const jasaUsaha = jasaUsahaAlloc[idx] || 0;
    const jasaSimpanan = jasaSimpananAlloc[idx] || 0;
    const jasaPinjaman = jasaPinjamanAlloc[idx] || 0;
    const totalShu = jasaUsaha + jasaSimpanan + jasaPinjaman;

    return {
      memberId: m.id,
      name: m.name,
      job: m.job,
      status: m.status,
      jasaUsaha,
      jasaSimpanan,
      jasaPinjaman,
      totalShu,
      simpananPokokWajib: memberSavingsList[idx] || 0,
      bungaPinjaman: memberBungaList[idx] || 0,
    };
  });
}

/**
 * Menghitung total estimasi jasa simpanan berjangka (bunga p.a.) untuk tahun buku tertentu.
 * Mengabaikan bilyet yang dibatalkan atau ditarik sebelum tahun buku.
 */
export function calculateAnnualBerjangkaInterest(
  savings: SavingsTransaction[],
  targetYear?: number
): number {
  return savings.reduce((sum, tx) => {
    if (tx.type !== 'berjangka') return sum;
    if (tx.statusBerjangka === 'dibatalkan') return sum;
    if (tx.txType === 'tarik' || (tx.txType as string) === 'penarikan') return sum;
    if (targetYear) {
      const txYear = getTransactionYear(tx.date);
      if (txYear !== null && txYear > targetYear) return sum;
      if (tx.statusBerjangka === 'selesai' && tx.completedDate) {
        const compYear = getTransactionYear(tx.completedDate);
        if (compYear !== null && compYear < targetYear) return sum;
      }
    }
    if (tx.accruedInterest !== undefined && tx.accruedInterest !== null && Number(tx.accruedInterest) > 0) {
      return sum + Number(tx.accruedInterest);
    }
    const rate = Number(tx.annualInterestRate ?? 6.0);
    const months = Number(tx.termMonths ?? 12);
    return sum + (Number(tx.amount) || 0) * (rate / 100) * (months / 12);
  }, 0);
}

export interface MemberShuFormulaRow {
  memberId: string;
  name: string;
  job: string;
  status: string;
  totalSimpanan: number;
  jasaPinjamanBasis: number;
  jasaUsaha: number;
  jasaSimpanan: number;
  jasaPinjaman: number;
  totalShu: number;
  jasaUsahaExact: number;
  jasaSimpananExact: number;
  jasaPinjamanExact: number;
  totalShuExact: number;
}

export interface MemberShuFormulaResult {
  shuUntukAnggota: number;
  jumlahAnggota: number;
  totalSimpananAnggota: number;
  jasaSimpananBerjangka: number;
  labaSimpanPinjam: number;
  totalBungaPinjamanAnggota: number;
  pembagiJasaPinjaman: number;
  usedFallbackLoanDenominator: boolean;
  porsiUsaha: number;
  porsiSimpanan: number;
  porsiPinjaman: number;
  danaJasaUsaha: number;
  danaJasaSimpanan: number;
  danaJasaPinjaman: number;
  tarifJasaUsaha: number;
  tarifJasaSimpanan: number;
  tarifJasaPinjaman: number;
  totalJasaUsahaRounded: number;
  totalJasaSimpananRounded: number;
  totalJasaPinjamanRounded: number;
  totalShuDiterima: number;
  selisihPembulatan: number;
  rows: MemberShuFormulaRow[];
}

/**
 * Perhitungan SHU per anggota berbasis formula penuh sesuai skema RAT BJS:
 * - Jasa Usaha (90%)    = Dana Jasa Usaha / Jumlah Anggota Berhak
 * - Jasa Simpanan (5%)  = Simpanan Anggota × (Dana Jasa Simpanan / Total Simpanan Anggota)
 * - Jasa Pinjaman (5%)  = Jasa Pinjaman Anggota × (Dana Jasa Pinjaman / Pembagi Jasa Pinjaman)
 *   di mana Pembagi Jasa Pinjaman = Sisa Laba Simpan Pinjam + Jasa Simpanan Berjangka.
 *   (Jika nilai tersebut 0 sementara ada angsuran bunga anggota, gunakan total bunga pinjaman anggota.)
 * - Total SHU Anggota   = pembulatan(Jasa Usaha + Jasa Simpanan + Jasa Pinjaman)
 */
export function calculateMemberShuBreakdown(params: {
  members: Member[];
  savings: SavingsTransaction[];
  repayments: LoanRepayment[];
  shuUntukAnggota: number;
  labaSimpanPinjam: number;
  ratYear?: number;
  porsiUsaha?: number;
  porsiSimpanan?: number;
  porsiPinjaman?: number;
}): MemberShuFormulaResult {
  const {
    members,
    savings,
    repayments,
    shuUntukAnggota,
    labaSimpanPinjam,
    ratYear,
    porsiUsaha = 90,
    porsiSimpanan = 5,
    porsiPinjaman = 5,
  } = params;

  const eligibleMembers = members.filter((m) => m.status !== 'keluar');
  const jumlahAnggota = eligibleMembers.length;

  const scopedSavings = ratYear
    ? savings.filter((s) => getTransactionYear(s.date) === ratYear)
    : savings;

  const scopedRepayments = ratYear
    ? repayments.filter((r) => getTransactionYear(r.date) === ratYear)
    : repayments;

  const eligibleIdSet = new Set(eligibleMembers.map((m) => m.id));
  const interestByMember = new Map<string, number>();
  let totalBungaPinjamanAnggota = 0;

  for (const r of scopedRepayments) {
    if (eligibleIdSet.has(r.memberId)) {
      const amt = Number(r.interestAmount) || 0;
      interestByMember.set(r.memberId, (interestByMember.get(r.memberId) || 0) + amt);
      totalBungaPinjamanAnggota += amt;
    }
  }

  let totalSimpananAnggota = 0;
  const memberBases = eligibleMembers.map((m) => {
    const sav = calculateMemberSavings(m.id, scopedSavings);
    const totalSimpanan = sav.pokok + sav.wajib;
    totalSimpananAnggota += totalSimpanan;
    const jasaPinjamanBasis = interestByMember.get(m.id) || 0;
    return {
      member: m,
      totalSimpanan,
      jasaPinjamanBasis,
    };
  });

  const jasaSimpananBerjangka = calculateAnnualBerjangkaInterest(savings, ratYear);
  const formulaPembagiPinjaman = Math.max(0, Number(labaSimpanPinjam) || 0) + jasaSimpananBerjangka;
  const usedFallbackLoanDenominator =
    formulaPembagiPinjaman <= 0 && totalBungaPinjamanAnggota > 0;
  const pembagiJasaPinjaman = usedFallbackLoanDenominator
    ? totalBungaPinjamanAnggota
    : formulaPembagiPinjaman;

  const safeShuPool = Math.max(0, Number(shuUntukAnggota) || 0);
  const danaJasaUsaha = safeShuPool * (porsiUsaha / 100);
  const danaJasaSimpanan = safeShuPool * (porsiSimpanan / 100);
  const danaJasaPinjaman = safeShuPool * (porsiPinjaman / 100);

  const tarifJasaUsaha = jumlahAnggota > 0 ? danaJasaUsaha / jumlahAnggota : 0;
  const tarifJasaSimpanan = totalSimpananAnggota > 0 ? danaJasaSimpanan / totalSimpananAnggota : 0;
  const tarifJasaPinjaman = pembagiJasaPinjaman > 0 ? danaJasaPinjaman / pembagiJasaPinjaman : 0;

  let totalJasaUsahaRounded = 0;
  let totalJasaSimpananRounded = 0;
  let totalJasaPinjamanRounded = 0;
  let totalShuDiterima = 0;

  const rows: MemberShuFormulaRow[] = memberBases.map(({ member, totalSimpanan, jasaPinjamanBasis }) => {
    const jasaUsahaExact = safeShuPool > 0 ? tarifJasaUsaha : 0;
    const jasaSimpananExact = safeShuPool > 0 && totalSimpananAnggota > 0 ? totalSimpanan * tarifJasaSimpanan : 0;
    const jasaPinjamanExact = safeShuPool > 0 && pembagiJasaPinjaman > 0 ? jasaPinjamanBasis * tarifJasaPinjaman : 0;
    const totalShuExact = jasaUsahaExact + jasaSimpananExact + jasaPinjamanExact;

    const jasaUsaha = Math.round(jasaUsahaExact);
    const jasaSimpanan = Math.round(jasaSimpananExact);
    const jasaPinjaman = Math.round(jasaPinjamanExact);
    const totalShu = Math.round(totalShuExact);

    totalJasaUsahaRounded += jasaUsaha;
    totalJasaSimpananRounded += jasaSimpanan;
    totalJasaPinjamanRounded += jasaPinjaman;
    totalShuDiterima += totalShu;

    return {
      memberId: member.id,
      name: member.name,
      job: member.job,
      status: member.status,
      totalSimpanan,
      jasaPinjamanBasis,
      jasaUsaha,
      jasaSimpanan,
      jasaPinjaman,
      totalShu,
      jasaUsahaExact,
      jasaSimpananExact,
      jasaPinjamanExact,
      totalShuExact,
    };
  });

  const selisihPembulatan = normalizeZero(Math.round(safeShuPool) - totalShuDiterima);

  return {
    shuUntukAnggota: normalizeZero(Math.round(safeShuPool)),
    jumlahAnggota,
    totalSimpananAnggota,
    jasaSimpananBerjangka: Math.round(jasaSimpananBerjangka),
    labaSimpanPinjam: Number(labaSimpanPinjam) || 0,
    totalBungaPinjamanAnggota: Math.round(totalBungaPinjamanAnggota),
    pembagiJasaPinjaman: Math.round(pembagiJasaPinjaman),
    usedFallbackLoanDenominator,
    porsiUsaha,
    porsiSimpanan,
    porsiPinjaman,
    danaJasaUsaha: Math.round(danaJasaUsaha),
    danaJasaSimpanan: Math.round(danaJasaSimpanan),
    danaJasaPinjaman: Math.round(danaJasaPinjaman),
    tarifJasaUsaha,
    tarifJasaSimpanan,
    tarifJasaPinjaman,
    totalJasaUsahaRounded,
    totalJasaSimpananRounded,
    totalJasaPinjamanRounded,
    totalShuDiterima,
    selisihPembulatan,
    rows,
  };
}
