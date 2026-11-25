import { supabase } from '../lib/supabase';
import { CashFlowRecord, AuthUser, Member, SavingsTransaction } from '../types';
import { sanitizeUuid } from '../utils/storage';
import { isSuperAdmin } from '../utils/permissions';
import { formatRupiah } from '../utils/formatters';

export interface CreateCashFlowInput {
  date: string;
  type: 'masuk' | 'keluar';
  category?: CashFlowRecord['category'];
  amount: number;
  description: string;
  referenceId?: string;
  targetAccount?: 'kas_koperasi' | 'kas_bank';
}

export interface CreateCashFlowActionResult {
  success: boolean;
  message: string;
  data?: CashFlowRecord;
  error?: string;
}

/**
 * Memetakan baris dari tabel `cash_flow_records` Supabase (snake_case)
 * ke interface `CashFlowRecord` aplikasi (camelCase).
 *
 * Kolom tabel Supabase `cash_flow_records`:
 * - id: string
 * - transaction_date: string
 * - type: string ('masuk' | 'keluar')
 * - category: string
 * - amount: number
 * - description: string
 * - reference_id: string
 * - target_account: string ('kas_koperasi' | 'kas_bank')
 * - created_at: string
 */
export function mapSupabaseCashFlowToCashFlow(row: any): CashFlowRecord {
  return {
    id: row.id,
    date: row.transaction_date || row.created_at || new Date().toISOString(),
    type: (row.type as 'masuk' | 'keluar') || 'masuk',
    category: row.category || 'operasional',
    amount: Number(row.amount) || 0,
    referenceId: row.reference_id || row.referenceId || row.id || '',
    description: row.description || '',
    targetAccount: row.target_account || row.targetAccount || 'kas_koperasi',
  };
}

export interface FetchCashFlowResponse {
  cashFlow: CashFlowRecord[];
  error: string | null;
  fromSupabase: boolean;
  totalCount: number;
}

/**
 * Mengambil data buku mutasi kas dari tabel Supabase `cash_flow_records`.
 *
 * Catatan Fallback:
 * Jika terjadi kegagalan jaringan atau query Supabase, data lokal/dummy
 * dari `loadCashFlow()` digunakan sebagai cadangan sementara (fallback).
 */
export async function fetchCashFlowFromSupabase(): Promise<FetchCashFlowResponse> {
  try {
    const { data, error } = await supabase
      .from('cash_flow_records')
      .select('*')
      .order('transaction_date', { ascending: false });

    if (error) {
      console.warn('Gagal memuat arus kas dari Supabase:', error.message);
      return {
        cashFlow: [],
        error: `Gagal mengambil data buku kas dari server: ${error.message}`,
        fromSupabase: false,
        totalCount: 0,
      };
    }

    const mapped = (data || []).map(mapSupabaseCashFlowToCashFlow);
    return {
      cashFlow: mapped,
      error: null,
      fromSupabase: true,
      totalCount: mapped.length,
    };
  } catch (err: any) {
    console.error('Terjadi pengecualian saat memuat buku kas dari Supabase:', err);
    return {
      cashFlow: [],
      error: 'Terjadi kendala jaringan saat memuat buku kas.',
      fromSupabase: false,
      totalCount: 0,
    };
  }
}

/**
 * Mencatat transaksi mutasi kas baru ke tabel Supabase `cash_flow_records`.
 */
export async function createCashFlowRecord(
  input: CreateCashFlowInput,
  currentUser?: AuthUser | null
): Promise<CreateCashFlowActionResult> {
  // 1. Role Guard: Hanya Super Admin yang berhak mencatat mutasi kas utama koperasi
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin / Bendahara yang memiliki wewenang untuk mencatat mutasi kas utama.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  // 2. Validasi Tanggal
  const cleanDate = (input.date || '').trim() || new Date().toISOString().split('T')[0];
  if (isNaN(new Date(cleanDate).getTime())) {
    return {
      success: false,
      message: 'Format tanggal transaksi kas tidak valid.',
      error: 'INVALID_DATE',
    };
  }

  // 3. Validasi Tipe Arus Kas
  if (input.type !== 'masuk' && input.type !== 'keluar') {
    return {
      success: false,
      message: 'Arah arus kas tidak valid. Harus pemasukan (masuk) atau pengeluaran (keluar).',
      error: 'INVALID_TYPE',
    };
  }

  // 4. Validasi Kategori: Blokir 'saldo_awal' agar tidak merusak rekonsiliasi
  if (input.category === 'saldo_awal') {
    return {
      success: false,
      message: 'Kategori "saldo_awal" tidak dapat dibuat lewat transaksi kas biasa. Gunakan menu resmi Rekonsiliasi Saldo Awal.',
      error: 'SALDO_AWAL_RESTRICTED',
    };
  }

  const allowedCategories: CashFlowRecord['category'][] = [
    'operasional',
    'operasional_sp',
    'biaya_admin',
    'unit_usaha',
    'simpanan',
    'tarik_simpanan',
    'pencairan_pinjaman',
    'angsuran_pokok',
    'angsuran_bunga',
  ];

  const category = input.category && allowedCategories.includes(input.category)
    ? input.category
    : 'operasional';

  // 5. Validasi Nominal (harus > 0)
  const amount = Number(input.amount);
  if (typeof amount !== 'number' || isNaN(amount) || !isFinite(amount) || amount <= 0) {
    return {
      success: false,
      message: 'Nominal transaksi kas harus berupa angka valid dan lebih besar dari 0.',
      error: 'INVALID_AMOUNT',
    };
  }

  // 6. Validasi Deskripsi / Uraian
  const cleanDescription = (input.description || '').trim();
  if (!cleanDescription) {
    return {
      success: false,
      message: 'Uraian atau keterangan transaksi kas wajib diisi.',
      error: 'MISSING_DESCRIPTION',
    };
  }

  // 7. Pemisahan Kas Fisik vs Kas Bank
  const targetAccount: 'kas_koperasi' | 'kas_bank' =
    input.targetAccount === 'kas_bank' ? 'kas_bank' : 'kas_koperasi';

  // 8. Generate ID Unik dan Nomor Referensi
  const now = new Date();
  const datePart = cleanDate.replace(/-/g, '').slice(2); // YYMMDD
  const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  const prefix = input.type === 'masuk' ? 'CSH-IN' : 'CSH-OUT';
  const generatedId = `${prefix}-${datePart}-${Date.now().toString().slice(-4)}-${randomSuffix}`;
  const refId =
    input.referenceId?.trim() ||
    `${input.type === 'masuk' ? 'BM' : 'BK'}-${datePart}-${Date.now().toString().slice(-4)}`;

  // 9. Bentuk Payload Sesuai Kolom Supabase `cash_flow_records`
  const insertPayload = {
    id: generatedId,
    transaction_date: cleanDate,
    type: input.type,
    category: category,
    amount: amount,
    reference_id: refId,
    description: cleanDescription,
    target_account: targetAccount,
    created_at: new Date().toISOString(),
  };

  try {
    // 10. INSERT ke tabel `cash_flow_records` Supabase
    const { data, error } = await supabase
      .from('cash_flow_records')
      .insert([insertPayload])
      .select('*')
      .single();

    if (error) {
      console.error('Gagal mencatat transaksi kas ke Supabase:', error);
      return {
        success: false,
        message: `Gagal mencatat transaksi kas ke server database: ${error.message}`,
        error: error.message,
      };
    }

    // 11. Catat ke tabel `audit_logs`
    const accountLabel = targetAccount === 'kas_bank' ? 'Kas di Bank' : 'Kas Tunai Fisik';
    const typeLabel = input.type === 'masuk' ? 'Pemasukan' : 'Pengeluaran';
    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        const auditPayload = {
          user_id: validUserUuid,
          actor_name: currentUser?.name || currentUser?.username || 'Super Admin',
          actor_role: currentUser?.role || 'super_admin',
          action: 'CREATE_CASH_FLOW',
          entity_type: 'cash_flow_records',
          entity_id: generatedId,
          description: `Mencatat ${typeLabel} (${accountLabel}) sebesar ${formatRupiah(amount)} - ${cleanDescription}`,
          new_data: insertPayload,
          created_at: new Date().toISOString(),
        };
        await supabase.from('audit_logs').insert([auditPayload]);
      }
    } catch (auditErr) {
      console.warn('Gagal mencatat audit log mutasi kas:', auditErr);
    }

    const insertedRecord = mapSupabaseCashFlowToCashFlow(data || insertPayload);

    return {
      success: true,
      message: `${typeLabel} sebesar ${formatRupiah(amount)} (${accountLabel}) berhasil dicatat resmi di server database.`,
      data: insertedRecord,
    };
  } catch (err: any) {
    console.error('Pengecualian saat mencatat mutasi kas:', err);
    return {
      success: false,
      message: `Terjadi kendala jaringan saat menyimpan transaksi kas: ${err.message || 'Koneksi gagal'}`,
      error: err.message,
    };
  }
}

/**
 * Menghapus transaksi kas operasional dari Supabase `cash_flow_records`.
 * Melarang penghapusan mutasi saldo awal.
 */
export async function deleteCashFlowRecord(
  id: string,
  currentUser?: AuthUser | null
): Promise<{ success: boolean; message: string; error?: string }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang memiliki wewenang untuk menghapus mutasi kas utama.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  try {
    const { data: existing, error: fetchErr } = await supabase
      .from('cash_flow_records')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return {
        success: false,
        message: 'Transaksi kas tidak ditemukan dalam database.',
        error: 'NOT_FOUND',
      };
    }

    if (existing.category === 'saldo_awal') {
      return {
        success: false,
        message: 'Mutasi saldo awal tidak dapat dihapus sembarangan. Gunakan fitur Reversal Rekonsiliasi Saldo Awal.',
        error: 'CANNOT_DELETE_SALDO_AWAL',
      };
    }

    const { error: delErr } = await supabase
      .from('cash_flow_records')
      .delete()
      .eq('id', id);

    if (delErr) {
      return {
        success: false,
        message: `Gagal menghapus transaksi kas: ${delErr.message}`,
        error: delErr.message,
      };
    }

    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        const auditPayload = {
          user_id: validUserUuid,
          actor_name: currentUser?.name || currentUser?.username || 'Super Admin',
          actor_role: currentUser?.role || 'super_admin',
          action: 'DELETE_CASH_FLOW',
          entity_type: 'cash_flow_records',
          entity_id: id,
          description: `Menghapus mutasi kas ${id} (${formatRupiah(existing.amount)}) - ${existing.description}`,
          new_data: { deletedRecord: existing },
          created_at: new Date().toISOString(),
        };
        await supabase.from('audit_logs').insert([auditPayload]);
      }
    } catch {}

    return {
      success: true,
      message: 'Transaksi kas berhasil dihapus dari server.',
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Terjadi kendala jaringan: ${err.message || 'Koneksi gagal'}`,
      error: err.message,
    };
  }
}

export function isMemberExitCashFlow(
  cf: Pick<CashFlowRecord, 'id' | 'referenceId' | 'category' | 'description'>
): boolean {
  const ref = (cf.referenceId || '').toUpperCase();
  const id = (cf.id || '').toUpperCase();
  const desc = (cf.description || '').toLowerCase();
  return (
    ref.startsWith('KELUAR-') ||
    id.startsWith('CSH-KLR-') ||
    (cf.category === 'tarik_simpanan' && desc.includes('anggota keluar'))
  );
}

/**
 * Mengubah tanggal transaksi pada `cash_flow_records` (khusus Super Admin, non saldo_awal).
 */
export async function updateCashFlowDate(
  id: string,
  newDate: string,
  currentUser?: AuthUser | null
): Promise<{ success: boolean; message: string; error?: string }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang dapat mengubah tanggal mutasi kas.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  const cleanDate = (newDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || isNaN(new Date(cleanDate).getTime())) {
    return {
      success: false,
      message: 'Format tanggal tidak valid. Gunakan YYYY-MM-DD.',
      error: 'INVALID_DATE',
    };
  }

  try {
    const { data: existing, error: fetchErr } = await supabase
      .from('cash_flow_records')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return {
        success: false,
        message: 'Transaksi kas tidak ditemukan dalam database.',
        error: 'NOT_FOUND',
      };
    }

    if (existing.category === 'saldo_awal') {
      return {
        success: false,
        message: 'Tanggal mutasi saldo awal tidak dapat diubah.',
        error: 'CANNOT_EDIT_SALDO_AWAL',
      };
    }

    const { error: updErr } = await supabase
      .from('cash_flow_records')
      .update({ transaction_date: cleanDate })
      .eq('id', id);

    if (updErr) {
      return {
        success: false,
        message: `Gagal memperbarui tanggal mutasi kas: ${updErr.message}`,
        error: updErr.message,
      };
    }

    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        await supabase.from('audit_logs').insert([
          {
            user_id: validUserUuid,
            actor_name: currentUser?.name || currentUser?.username || 'Super Admin',
            actor_role: currentUser?.role || 'super_admin',
            action: 'UPDATE_CASH_FLOW_DATE',
            entity_type: 'cash_flow_records',
            entity_id: id,
            description: `Mengubah tanggal mutasi kas ${id} (${existing.transaction_date} -> ${cleanDate}) - ${existing.description}`,
            old_data: { transaction_date: existing.transaction_date },
            new_data: { transaction_date: cleanDate },
            created_at: new Date().toISOString(),
          },
        ]);
      }
    } catch {}

    return {
      success: true,
      message: `Tanggal transaksi berhasil diubah ke ${cleanDate}.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Terjadi kendala jaringan: ${err.message || 'Koneksi gagal'}`,
      error: err.message,
    };
  }
}

/**
 * Memindahkan transaksi pengembalian simpanan anggota keluar yang masih bertahun 2026 ke 2025-12-31.
 */
export async function reclassify2026MemberExitsTo2025(
  cashFlow: CashFlowRecord[],
  currentUser?: AuthUser | null,
  targetDate = '2025-12-31'
): Promise<{ success: boolean; updatedCount: number; message: string }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      updatedCount: 0,
      message: 'Hanya Super Admin yang dapat memindahkan tanggal mutasi anggota keluar.',
    };
  }

  const targets = cashFlow.filter((cf) => {
    const d = String(cf.date || '').slice(0, 10);
    return isMemberExitCashFlow(cf) && d.startsWith('2026-');
  });

  if (targets.length === 0) {
    return {
      success: true,
      updatedCount: 0,
      message: 'Tidak ada mutasi anggota keluar bertanggal 2026.',
    };
  }

  try {
    const ids = targets.map((t) => t.id);
    const { error } = await supabase
      .from('cash_flow_records')
      .update({ transaction_date: targetDate })
      .in('id', ids);

    if (error) {
      return {
        success: false,
        updatedCount: 0,
        message: `Gagal memindahkan mutasi anggota keluar ke 2025: ${error.message}`,
      };
    }

    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        await supabase.from('audit_logs').insert([
          {
            user_id: validUserUuid,
            actor_name: currentUser?.name || currentUser?.username || 'Super Admin',
            actor_role: currentUser?.role || 'super_admin',
            action: 'RECLASSIFY_MEMBER_EXIT_2025',
            entity_type: 'cash_flow_records',
            entity_id: ids.join(','),
            description: `Memindahkan ${ids.length} mutasi pengembalian simpanan anggota keluar dari 2026 ke ${targetDate}`,
            new_data: { ids, transaction_date: targetDate },
            created_at: new Date().toISOString(),
          },
        ]);
      }
    } catch {}

    return {
      success: true,
      updatedCount: ids.length,
      message: `${ids.length} mutasi pengembalian simpanan anggota keluar berhasil dipindahkan ke 31 Des 2025 dan dikeluarkan dari 2026.`,
    };
  } catch (err: any) {
    return {
      success: false,
      updatedCount: 0,
      message: `Kendala jaringan saat memindahkan tanggal mutasi: ${err.message || 'Koneksi gagal'}`,
    };
  }
}

export function isMemberExitSavings(
  tx: Pick<SavingsTransaction, 'id' | 'memberId' | 'txType' | 'notes'>,
  exitedMemberIds: Set<string>
): boolean {
  const isTarik = tx.txType === 'tarik' || (tx.txType as string) === 'penarikan';
  if (!isTarik) return false;
  const id = (tx.id || '').toUpperCase();
  const notes = (tx.notes || '').toLowerCase();
  return (
    id.startsWith('SMP-KLR-') ||
    notes.includes('anggota keluar') ||
    notes.includes('pengembalian 100%') ||
    exitedMemberIds.has((tx.memberId || '').toUpperCase().trim())
  );
}

/**
 * Memindahkan seluruh jejak transaksi penarikan anggota keluar bertanggal 2026 (<= maxDateCutoff)
 * ke 2025-12-31 pada cash_flow_records, savings_transactions, dan catatan members.notes.
 */
export async function reclassifyAll2026MemberExitsTo2025(params: {
  cashFlow: CashFlowRecord[];
  savings: SavingsTransaction[];
  members: Member[];
  currentUser?: AuthUser | null;
  targetDate?: string;
  maxDateCutoff?: string;
}): Promise<{
  success: boolean;
  updatedCashFlowCount: number;
  updatedSavingsCount: number;
  updatedMembersCount: number;
  message: string;
}> {
  const {
    cashFlow,
    savings,
    members,
    currentUser,
    targetDate = '2025-12-31',
    maxDateCutoff = '2026-11-23',
  } = params;

  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      updatedCashFlowCount: 0,
      updatedSavingsCount: 0,
      updatedMembersCount: 0,
      message: 'Hanya Super Admin yang dapat memindahkan tanggal mutasi anggota keluar.',
    };
  }

  const exitedMembers = members.filter(
    (m) => m.status === 'keluar' || m.status === 'nonaktif'
  );
  const exitedMemberIds = new Set(
    exitedMembers.map((m) => (m.id || '').toUpperCase().trim()).filter(Boolean)
  );

  const cfTargets = cashFlow.filter((cf) => {
    const d = String(cf.date || '').slice(0, 10);
    if (!d.startsWith('2026-') || d > maxDateCutoff) return false;
    if (isMemberExitCashFlow(cf)) return true;
    if (cf.category === 'tarik_simpanan') {
      const desc = (cf.description || '').toUpperCase();
      for (const id of exitedMemberIds) {
        if (desc.includes(id)) return true;
      }
    }
    return false;
  });

  const savTargets = savings.filter((tx) => {
    const d = String(tx.date || '').slice(0, 10);
    if (!d.startsWith('2026-') || d > maxDateCutoff) return false;
    return isMemberExitSavings(tx, exitedMemberIds);
  });

  const memberTargets = exitedMembers.filter((m) => {
    const notes = m.notes || '';
    const match = notes.match(/2026-\d{2}-\d{2}/);
    return Boolean(match && match[0] <= maxDateCutoff);
  });

  if (cfTargets.length === 0 && savTargets.length === 0 && memberTargets.length === 0) {
    return {
      success: true,
      updatedCashFlowCount: 0,
      updatedSavingsCount: 0,
      updatedMembersCount: 0,
      message: 'Tidak ada transaksi penarikan anggota keluar bertanggal 2026.',
    };
  }

  try {
    let updatedCashFlowCount = 0;
    let updatedSavingsCount = 0;
    let updatedMembersCount = 0;

    if (cfTargets.length > 0) {
      const cfIds = cfTargets.map((t) => t.id);
      const { error } = await supabase
        .from('cash_flow_records')
        .update({ transaction_date: targetDate })
        .in('id', cfIds);
      if (error) {
        return {
          success: false,
          updatedCashFlowCount: 0,
          updatedSavingsCount: 0,
          updatedMembersCount: 0,
          message: `Gagal memperbarui Buku Mutasi Kas: ${error.message}`,
        };
      }
      updatedCashFlowCount = cfIds.length;
    }

    if (savTargets.length > 0) {
      const savIds = savTargets.map((t) => t.id);
      const { error } = await supabase
        .from('savings_transactions')
        .update({ transaction_date: targetDate })
        .in('id', savIds);
      if (error) {
        return {
          success: false,
          updatedCashFlowCount,
          updatedSavingsCount: 0,
          updatedMembersCount: 0,
          message: `Gagal memperbarui Riwayat Simpanan: ${error.message}`,
        };
      }
      updatedSavingsCount = savIds.length;
    }

    for (const m of memberTargets) {
      const updatedNotes = (m.notes || '').replace(/2026-\d{2}-\d{2}/g, (found) =>
        found <= maxDateCutoff ? targetDate : found
      );
      const { error } = await supabase
        .from('members')
        .update({ notes: updatedNotes })
        .eq('id', m.id);
      if (!error) {
        updatedMembersCount++;
      }
    }

    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        await supabase.from('audit_logs').insert([
          {
            user_id: validUserUuid,
            actor_name: currentUser?.name || currentUser?.username || 'Super Admin',
            actor_role: currentUser?.role || 'super_admin',
            action: 'RECLASSIFY_MEMBER_EXIT_2025_ALL',
            entity_type: 'cash_flow_records',
            entity_id: `CF:${updatedCashFlowCount},SAV:${updatedSavingsCount},MEM:${updatedMembersCount}`,
            description: `Memindahkan transaksi anggota keluar dari 2026 ke ${targetDate} (${updatedCashFlowCount} buku kas, ${updatedSavingsCount} riwayat simpanan, ${updatedMembersCount} catatan anggota)`,
            new_data: {
              targetDate,
              updatedCashFlowCount,
              updatedSavingsCount,
              updatedMembersCount,
            },
            created_at: new Date().toISOString(),
          },
        ]);
      }
    } catch {}

    return {
      success: true,
      updatedCashFlowCount,
      updatedSavingsCount,
      updatedMembersCount,
      message: `Transaksi anggota keluar berhasil dipindahkan ke 31 Des 2025 (${updatedCashFlowCount} buku kas, ${updatedSavingsCount} simpanan, ${updatedMembersCount} catatan anggota).`,
    };
  } catch (err: any) {
    return {
      success: false,
      updatedCashFlowCount: 0,
      updatedSavingsCount: 0,
      updatedMembersCount: 0,
      message: `Kendala jaringan saat memindahkan tanggal transaksi anggota keluar: ${err.message || 'Koneksi gagal'}`,
    };
  }
}

