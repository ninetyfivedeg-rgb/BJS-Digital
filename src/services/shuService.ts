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

export interface ShuSimulationResult {
  simulatedNetShu: number;
  alokasiShuAnggotaTotal: number; // 40%
  cadanganModal: number;          // 30%
  danaPengurus: number;           // 10%
  danaPengawas: number;           // 5%
  danaSosial: number;             // 5%
  danaPendidikan: number;         // 5%
  danaPembangunanKerja: number;   // 5%
  totalAlokasi: number;           // 100%
  poolJasaUsaha90: number;        // 90% dari 40% (36% total)
  poolJasaSimpanan5: number;      // 5% dari 40% (2% total)
  poolJasaPinjaman5: number;      // 5% dari 40% (2% total)
}

/**
 * Menghitung simulasi skenario (What-If) pembagian SHU Koperasi.
 * Menggunakan persentase dan aturan alokasi AD/ART yang 100% identik dengan calculateCooperativeShu
 * (Single Source of Truth), tanpa mengubah data riil ataupun database.
 */
export function calculateShuSimulation(simulatedNetShu: number): ShuSimulationResult {
  const safeShu = Math.max(0, Number(simulatedNetShu) || 0);

  const alokasiShuAnggotaTotal = Math.round(safeShu * 0.40); // 40% Hak Anggota
  const cadanganModal = Math.round(safeShu * 0.30);          // 30% Cadangan Modal
  const danaPengurus = Math.round(safeShu * 0.10);           // 10% Pengurus
  const danaPengawas = Math.round(safeShu * 0.05);           // 5% Pengawas
  const danaSosial = Math.round(safeShu * 0.05);             // 5% Sosial
  const danaPendidikan = Math.round(safeShu * 0.05);         // 5% Pendidikan
  const danaPembangunanKerja = Math.round(safeShu * 0.05);   // 5% Pembangunan Daerah Kerja

  const totalAlokasi =
    alokasiShuAnggotaTotal +
    cadanganModal +
    danaPengurus +
    danaPengawas +
    danaSosial +
    danaPendidikan +
    danaPembangunanKerja;

  const poolJasaUsaha90 = Math.round(alokasiShuAnggotaTotal * 0.90);
  const poolJasaSimpanan5 = Math.round(alokasiShuAnggotaTotal * 0.05);
  const poolJasaPinjaman5 = Math.round(alokasiShuAnggotaTotal * 0.05);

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

  const alokasiShuAnggotaTotal = Math.round(distributableShu * 0.40); // 40% Hak Anggota
  const cadanganModal = Math.round(distributableShu * 0.30);          // 30% Cadangan Modal
  const danaPengurus = Math.round(distributableShu * 0.10);           // 10% Pengurus
  const danaPengawas = Math.round(distributableShu * 0.05);           // 5% Pengawas
  const danaSosial = Math.round(distributableShu * 0.05);             // 5% Sosial
  const danaPendidikan = Math.round(distributableShu * 0.05);         // 5% Pendidikan
  const danaPembangunanKerja = Math.round(distributableShu * 0.05);   // 5% Pembangunan Daerah Kerja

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
 * - Basis Simpanan Pokok & Wajib membaca akumulasi transaksi simpanan s.d. akhir tahun RAT (`<= ratYear`)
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
    ? savings.filter((s) => {
        const y = getTransactionYear(s.date);
        return y === null || y <= ratYear;
      })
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
