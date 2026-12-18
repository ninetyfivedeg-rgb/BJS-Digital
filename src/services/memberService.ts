import { supabase } from '../lib/supabase';
import { Member, MemberStatus, AuthUser } from '../types';
import { sanitizeUuid, calculateLoanRemaining } from '../utils/storage';
import { isSuperAdmin } from '../utils/permissions';
import { formatRupiah } from '../utils/formatters';
import { deleteMemberLoginAccount } from '../utils/auth';

/**
 * Memetakan baris dari tabel `members` Supabase (snake_case)
 * secara presisi ke interface `Member` aplikasi (camelCase).
 */
export function mapSupabaseMemberToMember(row: any): Member {
  return {
    id: row.id,
    nik: row.nik || '',
    name: row.name || '',
    phone: row.phone || '',
    address: row.address || '',
    joinDate: row.join_date || row.joinDate || '',
    joinYear: row.join_year ?? row.joinYear,
    calculatedMonths: row.calculated_months ?? row.calculatedMonths,
    initialTotalSavings: row.initial_total_savings ?? row.initialTotalSavings,
    job: row.job || 'Dinas',
    status: (row.status as MemberStatus) || 'aktif',
    notes: row.notes || undefined,
  };
}

export interface FetchMembersResponse {
  members: Member[];
  error: string | null;
  fromSupabase: boolean;
  totalCount: number;
}

/**
 * Mengambil data anggota langsung dari tabel Supabase `members` tanpa fallback lokal.
 */
export async function fetchMembersFromSupabase(): Promise<FetchMembersResponse> {
  try {
    const { data, error } = await supabase
      .from('members')
      .select('*')
      .order('id', { ascending: true });

    if (error) {
      console.warn('Gagal memuat data anggota dari Supabase:', error.message);
      return {
        members: [],
        error: `Gagal mengambil data anggota dari server: ${error.message}`,
        fromSupabase: false,
        totalCount: 0,
      };
    }

    const mapped = (data || []).map(mapSupabaseMemberToMember);
    return {
      members: mapped,
      error: null,
      fromSupabase: true,
      totalCount: mapped.length,
    };
  } catch (err: any) {
    console.error('Terjadi pengecualian saat mengambil data anggota dari Supabase:', err);
    return {
      members: [],
      error: 'Terjadi kendala jaringan saat mengambil data anggota dari server.',
      fromSupabase: false,
      totalCount: 0,
    };
  }
}

/**
 * Memperbarui data anggota di tabel Supabase `members` (hanya Super Admin).
 */
export async function updateMemberInSupabase(
  updatedMember: Member,
  currentUser?: AuthUser | null
): Promise<{ success: boolean; message: string; data?: Member; error?: string }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang memperbarui data anggota.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  try {
    // Cegah transisi status -> 'keluar' melewati update biasa tanpa prosedur pelunasan & pengembalian simpanan
    if (updatedMember.status === 'keluar') {
      const { data: existingRow } = await supabase
        .from('members')
        .select('status')
        .eq('id', updatedMember.id)
        .single();

      if (existingRow && existingRow.status !== 'keluar') {
        return {
          success: false,
          message:
            'Perubahan status menjadi KELUAR wajib melalui proses verifikasi bebas pinjaman & pengembalian simpanan 100%.',
          error: 'EXIT_WORKFLOW_REQUIRED',
        };
      }
    }

    const updatePayload: any = {
      name: updatedMember.name?.trim(),
      nik: updatedMember.nik?.trim() || '',
      phone: updatedMember.phone?.trim() || '',
      address: updatedMember.address?.trim() || '',
      job: updatedMember.job?.trim() || 'Dinas',
      status: updatedMember.status || 'aktif',
      notes: updatedMember.notes?.trim() || null,
    };

    const { data, error } = await supabase
      .from('members')
      .update(updatePayload)
      .eq('id', updatedMember.id)
      .select('*')
      .single();

    if (error) {
      console.error('Gagal memperbarui data anggota di Supabase:', error);
      return {
        success: false,
        message: `Gagal memperbarui data anggota di server: ${error.message}`,
        error: error.message,
      };
    }

    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        const auditPayload = {
          user_id: validUserUuid,
          actor_name: currentUser?.name || currentUser?.username || 'Super Admin',
          actor_role: currentUser?.role || 'super_admin',
          action: 'UPDATE_MEMBER',
          entity_type: 'members',
          entity_id: updatedMember.id,
          description: `Memperbarui data anggota ${updatedMember.id} (${updatedMember.name}) - Status: ${updatedMember.status}`,
          new_data: updatePayload,
          created_at: new Date().toISOString(),
        };
        await supabase.from('audit_logs').insert([auditPayload]);
      }
    } catch {}

    return {
      success: true,
      message: `Data anggota ${updatedMember.name} (${updatedMember.id}) berhasil diperbarui resmi di database.`,
      data: mapSupabaseMemberToMember(data || updatedMember),
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Terjadi kendala jaringan: ${err.message || 'Koneksi gagal'}`,
      error: err.message,
    };
  }
}

export interface ProcessMemberExitInput {
  updatedMember: Member;
  targetAccount: 'kas_koperasi' | 'kas_bank';
  exitDate: string;
  notes?: string;
  deactivateProfile?: boolean;
}

export interface ProcessMemberExitResult {
  success: boolean;
  message: string;
  data?: Member;
  refundedPokok?: number;
  refundedWajib?: number;
  totalRefunded?: number;
  cashFlowId?: string;
  exitDate?: string;
  targetAccount?: 'kas_koperasi' | 'kas_bank';
  error?: string;
}

/**
 * Memproses pengunduran diri / keluar anggota secara resmi:
 * 1. Menolak otomatis jika anggota masih memiliki pinjaman belum lunas / dalam proses.
 * 2. Menghitung saldo Simpanan Pokok & Wajib (100%) dari database Supabase.
 * 3. Mencatat transaksi penarikan ('tarik') di `savings_transactions` agar saldo menjadi Rp 0.
 * 4. Mengurangi Kas Utama Koperasi (`cash_flow_records`: kas_koperasi / kas_bank) sebesar total pengembalian.
 * 5. Mengubah status anggota menjadi 'keluar' (dan menonaktifkan profil login jika diminta).
 */
export async function processMemberExitInSupabase(
  input: ProcessMemberExitInput,
  currentUser?: AuthUser | null
): Promise<ProcessMemberExitResult> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang memproses anggota keluar.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  const { updatedMember } = input;
  const cleanMemberId = updatedMember.id?.trim();
  if (!cleanMemberId) {
    return {
      success: false,
      message: 'ID Anggota tidak valid.',
      error: 'INVALID_MEMBER_ID',
    };
  }

  if (currentUser?.memberId && currentUser.memberId.toLowerCase() === cleanMemberId.toLowerCase()) {
    return {
      success: false,
      message: 'Tidak diperbolehkan mengubah akun keanggotaan Anda sendiri menjadi Keluar saat sedang aktif login.',
      error: 'CANNOT_EXIT_SELF',
    };
  }

  const cleanExitDate = (input.exitDate || '').trim() || new Date().toISOString().split('T')[0];
  if (isNaN(new Date(cleanExitDate).getTime())) {
    return {
      success: false,
      message: 'Format tanggal keluar tidak valid.',
      error: 'INVALID_DATE',
    };
  }

  const targetAccount: 'kas_koperasi' | 'kas_bank' =
    input.targetAccount === 'kas_bank' ? 'kas_bank' : 'kas_koperasi';

  try {
    // 1. Cek status anggota saat ini di database (cegah pengembalian ganda)
    const { data: existingMember, error: memberFetchErr } = await supabase
      .from('members')
      .select('*')
      .eq('id', cleanMemberId)
      .single();

    if (memberFetchErr || !existingMember) {
      return {
        success: false,
        message: `Gagal memverifikasi data anggota ${cleanMemberId} di server: ${memberFetchErr?.message || 'Tidak ditemukan'}`,
        error: 'MEMBER_NOT_FOUND',
      };
    }

    if (existingMember.status === 'keluar') {
      return {
        success: false,
        message: `Anggota ${cleanMemberId} sudah berstatus KELUAR sebelumnya.`,
        error: 'ALREADY_EXITED',
      };
    }

    // 2. Validasi Keras dari Database: Tolak jika masih ada tunggakan / pinjaman belum lunas
    const [loansRes, repaymentsRes] = await Promise.all([
      supabase.from('loans').select('*').eq('member_id', cleanMemberId),
      supabase.from('loan_repayments').select('*').eq('member_id', cleanMemberId),
    ]);

    if (loansRes.error) {
      return {
        success: false,
        message: `Gagal memverifikasi status pinjaman anggota di server: ${loansRes.error.message}`,
        error: 'LOAN_CHECK_FAILED',
      };
    }

    const dbLoans = loansRes.data || [];
    const loanIds = dbLoans.map((l: any) => l.id).filter(Boolean);
    let dbSchedules: any[] = [];
    if (loanIds.length > 0) {
      const schedulesRes = await supabase
        .from('loan_schedules')
        .select('*')
        .in('loan_id', loanIds);
      if (schedulesRes.error) {
        return {
          success: false,
          message: `Gagal memverifikasi jadwal cicilan pinjaman anggota: ${schedulesRes.error.message}`,
          error: 'SCHEDULE_CHECK_FAILED',
        };
      }
      dbSchedules = schedulesRes.data || [];
    }

    const dbRepayments = repaymentsRes.data || [];
    const unsettledLoanDescriptions: string[] = [];

    for (const row of dbLoans) {
      const rawStatus = String(row.status || 'aktif').toLowerCase();
      if (rawStatus === 'ditolak' || rawStatus === 'lunas') {
        continue;
      }

      const loanSchedules = dbSchedules.filter((s: any) => s.loan_id === row.id);
      const loanReps = dbRepayments.filter((r: any) => r.loan_id === row.id);
      const amount = Number(row.amount) || 0;
      const tenorMonths = Number(row.tenor_months) || 12;
      const rate = Number(row.interest_rate_per_month) || 1.1;

      const mappedSchedules = loanSchedules.map((s: any) => {
        const mNo = Number(s.installment_no) || 1;
        const paidRep = loanReps.find((r: any) => Number(r.installment_no) === mNo);
        return {
          month: mNo,
          dueDate: s.due_date || '',
          principal: Number(s.principal) || Math.round(amount / tenorMonths),
          interest: Number(s.interest) || Math.round(amount * (rate / 100)),
          totalInstallment: Number(s.total_installment) || 0,
          isPaid: Boolean(s.is_paid || paidRep),
        };
      });

      const isAllPaid =
        mappedSchedules.length > 0 && mappedSchedules.every((s: any) => s.isPaid);
      if (isAllPaid) {
        continue;
      }

      const rem = calculateLoanRemaining({
        id: row.id,
        memberId: cleanMemberId,
        memberName: updatedMember.name,
        amount,
        tenorMonths,
        interestRatePerMonth: rate,
        adminFee: Number(row.admin_fee) || 0,
        monthlyPrincipal: Math.round(amount / tenorMonths),
        monthlyInterest: Math.round(amount * (rate / 100)),
        monthlyTotal: 0,
        totalLoanAmount: amount,
        startDate: row.start_date || '',
        status: rawStatus as any,
        purpose: row.purpose || '',
        schedules: mappedSchedules,
      });

      unsettledLoanDescriptions.push(
        `${row.id} (Status: ${rawStatus.toUpperCase()}, Sisa Pokok: ${formatRupiah(rem.remainingPrincipal)})`
      );
    }

    if (unsettledLoanDescriptions.length > 0) {
      return {
        success: false,
        message: `Penolakan Otomatis: Anggota ${updatedMember.name} (${cleanMemberId}) masih memiliki ${unsettledLoanDescriptions.length} pinjaman yang belum lunas (${unsettledLoanDescriptions.join('; ')}). Selesaikan atau lunasi seluruh pinjaman terlebih dahulu sebelum mengubah status menjadi KELUAR.`,
        error: 'UNPAID_LOANS',
      };
    }

    // 3. Hitung 100% Saldo Simpanan Pokok & Wajib langsung dari Supabase `savings_transactions`
    const { data: dbSavings, error: savingsFetchErr } = await supabase
      .from('savings_transactions')
      .select('id, type, tx_type, amount')
      .eq('member_id', cleanMemberId);

    if (savingsFetchErr) {
      return {
        success: false,
        message: `Gagal menghitung saldo simpanan anggota dari server: ${savingsFetchErr.message}`,
        error: 'SAVINGS_CHECK_FAILED',
      };
    }

    let pokokBalance = 0;
    let wajibBalance = 0;
    for (const s of dbSavings || []) {
      const sign = s.tx_type === 'tarik' || s.tx_type === 'penarikan' ? -1 : 1;
      const amt = Number(s.amount) || 0;
      if (s.type === 'pokok') pokokBalance += sign * amt;
      else if (s.type === 'wajib') wajibBalance += sign * amt;
    }
    pokokBalance = Math.max(0, pokokBalance);
    wajibBalance = Math.max(0, wajibBalance);
    const totalRefund = pokokBalance + wajibBalance;

    // 4. Siapkan & jalankan mutasi dengan pengaman rollback
    const datePart = cleanExitDate.replace(/-/g, '');
    const timeSuffix = Date.now().toString().slice(-4);
    const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
    const adminName = currentUser?.name || currentUser?.username || 'Super Admin BJS';
    const cleanNotes = input.notes?.trim();

    const insertedSavingsIds: string[] = [];
    let insertedCashFlowId: string | null = null;

    const rollbackWrites = async () => {
      try {
        if (insertedSavingsIds.length > 0) {
          await supabase.from('savings_transactions').delete().in('id', insertedSavingsIds);
        }
        if (insertedCashFlowId) {
          await supabase.from('cash_flow_records').delete().eq('id', insertedCashFlowId);
        }
      } catch (rbErr) {
        console.error('Rollback gagal saat proses anggota keluar:', rbErr);
      }
    };

    const savingsRowsToInsert: any[] = [];
    if (pokokBalance > 0) {
      const id = `SMP-KLR-PKK-${datePart}-${timeSuffix}-${rand}`;
      insertedSavingsIds.push(id);
      savingsRowsToInsert.push({
        id,
        member_id: cleanMemberId,
        member_name: updatedMember.name?.trim() || existingMember.name,
        type: 'pokok',
        tx_type: 'tarik',
        amount: pokokBalance,
        transaction_date: cleanExitDate,
        admin_name: adminName,
        notes: `Pengembalian 100% Simpanan Pokok (Anggota Keluar)${cleanNotes ? ` - ${cleanNotes}` : ''}`,
      });
    }

    if (wajibBalance > 0) {
      const id = `SMP-KLR-WJB-${datePart}-${timeSuffix}-${rand}`;
      insertedSavingsIds.push(id);
      savingsRowsToInsert.push({
        id,
        member_id: cleanMemberId,
        member_name: updatedMember.name?.trim() || existingMember.name,
        type: 'wajib',
        tx_type: 'tarik',
        amount: wajibBalance,
        transaction_date: cleanExitDate,
        admin_name: adminName,
        notes: `Pengembalian 100% Simpanan Wajib (Anggota Keluar)${cleanNotes ? ` - ${cleanNotes}` : ''}`,
      });
    }

    if (savingsRowsToInsert.length > 0) {
      const { error: savInsErr } = await supabase
        .from('savings_transactions')
        .insert(savingsRowsToInsert);

      if (savInsErr) {
        return {
          success: false,
          message: `Gagal mencatat transaksi pengembalian simpanan ke server: ${savInsErr.message}`,
          error: savInsErr.message,
        };
      }
    }

    // 5. Kurangi Kas Utama Koperasi (cash_flow_records: kas_koperasi / kas_bank SAJA)
    if (totalRefund > 0) {
      const cfDatePart = datePart.slice(2);
      const cfId = `CSH-KLR-${cfDatePart}-${timeSuffix}-${rand}`;
      insertedCashFlowId = cfId;

      const cfPayload = {
        id: cfId,
        transaction_date: cleanExitDate,
        type: 'keluar',
        category: 'tarik_simpanan',
        amount: totalRefund,
        reference_id: `KELUAR-${cleanMemberId}-${cfDatePart}`,
        description: `Pengembalian 100% Simpanan Pokok (${formatRupiah(pokokBalance)}) & Wajib (${formatRupiah(wajibBalance)}) Anggota Keluar: ${updatedMember.name?.trim() || existingMember.name} (${cleanMemberId})${cleanNotes ? ` - ${cleanNotes}` : ''}`,
        target_account: targetAccount,
        created_at: new Date().toISOString(),
      };

      const { error: cfInsErr } = await supabase
        .from('cash_flow_records')
        .insert([cfPayload]);

      if (cfInsErr) {
        await rollbackWrites();
        return {
          success: false,
          message: `Gagal mengurangi Kas Utama Koperasi di server: ${cfInsErr.message}`,
          error: cfInsErr.message,
        };
      }
    }

    // 6. Perbarui status anggota menjadi 'keluar'
    const memberUpdatePayload: any = {
      name: updatedMember.name?.trim() || existingMember.name,
      nik: updatedMember.nik?.trim() || '',
      phone: updatedMember.phone?.trim() || '',
      address: updatedMember.address?.trim() || '',
      job: updatedMember.job?.trim() || 'Dinas',
      status: 'keluar',
      notes: cleanNotes
        ? `${updatedMember.notes?.trim() ? `${updatedMember.notes.trim()} | ` : ''}Keluar (${cleanExitDate}): ${cleanNotes}`
        : updatedMember.notes?.trim() || `Keluar pada ${cleanExitDate} (Pengembalian Pokok + Wajib: ${formatRupiah(totalRefund)})`,
    };

    const { data: updatedMemberRow, error: memUpdErr } = await supabase
      .from('members')
      .update(memberUpdatePayload)
      .eq('id', cleanMemberId)
      .select('*')
      .single();

    if (memUpdErr) {
      await rollbackWrites();
      return {
        success: false,
        message: `Gagal memperbarui status keanggotaan menjadi KELUAR: ${memUpdErr.message}`,
        error: memUpdErr.message,
      };
    }

    // 7. Opsional: Nonaktifkan akun login anggota di tabel profiles
    if (input.deactivateProfile !== false) {
      try {
        await supabase
          .from('profiles')
          .update({ is_active: false })
          .eq('member_id', cleanMemberId);
      } catch (profErr) {
        console.warn('Peringatan: gagal menonaktifkan profil login anggota keluar:', profErr);
      }
    }

    // 8. Catat Audit Log resmi
    const accountLabel = targetAccount === 'kas_bank' ? 'Kas di Bank' : 'Kas Tunai Fisik';
    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        await supabase.from('audit_logs').insert([
          {
            user_id: validUserUuid,
            actor_name: adminName,
            actor_role: currentUser?.role || 'super_admin',
            action: 'MEMBER_EXIT_REFUND',
            entity_type: 'members',
            entity_id: cleanMemberId,
            description: `Proses Anggota Keluar ${cleanMemberId} (${memberUpdatePayload.name}): Pengembalian 100% Pokok ${formatRupiah(pokokBalance)} + Wajib ${formatRupiah(wajibBalance)} = ${formatRupiah(totalRefund)} dari Kas Utama (${accountLabel})`,
            old_data: { status: existingMember.status },
            new_data: {
              status: 'keluar',
              exitDate: cleanExitDate,
              targetAccount,
              refundedPokok: pokokBalance,
              refundedWajib: wajibBalance,
              totalRefunded: totalRefund,
              cashFlowId: insertedCashFlowId,
              savingsIds: insertedSavingsIds,
            },
            created_at: new Date().toISOString(),
          },
        ]);
      }
    } catch (auditErr) {
      console.warn('Gagal mencatat audit log anggota keluar:', auditErr);
    }

    return {
      success: true,
      message:
        totalRefund > 0
          ? `Anggota ${memberUpdatePayload.name} (${cleanMemberId}) resmi berstatus KELUAR. Pengembalian simpanan ${formatRupiah(totalRefund)} telah memotong ${accountLabel} Koperasi.`
          : `Anggota ${memberUpdatePayload.name} (${cleanMemberId}) resmi berstatus KELUAR (saldo simpanan pokok & wajib Rp 0).`,
      data: mapSupabaseMemberToMember(updatedMemberRow || { ...updatedMember, status: 'keluar' }),
      refundedPokok: pokokBalance,
      refundedWajib: wajibBalance,
      totalRefunded: totalRefund,
      cashFlowId: insertedCashFlowId || undefined,
      exitDate: cleanExitDate,
      targetAccount,
    };
  } catch (err: any) {
    console.error('Terjadi pengecualian saat memproses anggota keluar:', err);
    return {
      success: false,
      message: `Terjadi kendala jaringan saat memproses anggota keluar: ${err.message || 'Koneksi gagal'}`,
      error: err.message,
    };
  }
}

/**
 * Menambahkan data anggota baru ke tabel Supabase `members` (hanya Super Admin).
 */
export async function createMemberInSupabase(
  newMember: Member,
  currentUser?: AuthUser | null
): Promise<{ success: boolean; message: string; data?: Member; error?: string }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang mendaftarkan anggota baru.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  try {
    const insertPayload: any = {
      id: newMember.id,
      name: newMember.name?.trim(),
      nik: newMember.nik?.trim() || '',
      phone: newMember.phone?.trim() || '',
      address: newMember.address?.trim() || '',
      job: newMember.job?.trim() || 'Dinas',
      status: newMember.status || 'aktif',
      join_date: newMember.joinDate || new Date().toISOString().split('T')[0],
      join_year: newMember.joinYear || new Date().getFullYear(),
      notes: newMember.notes?.trim() || null,
      created_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('members')
      .insert([insertPayload])
      .select('*')
      .single();

    if (error) {
      console.error('Gagal menambahkan anggota ke Supabase:', error);
      return {
        success: false,
        message: `Gagal mendaftarkan anggota baru ke server: ${error.message}`,
        error: error.message,
      };
    }

    try {
      const validUserUuid = sanitizeUuid(currentUser?.id);
      if (validUserUuid) {
        const auditPayload = {
          user_id: validUserUuid,
          actor_name: currentUser?.name || currentUser?.username || 'Super Admin',
          actor_role: currentUser?.role || 'super_admin',
          action: 'CREATE_MEMBER',
          entity_type: 'members',
          entity_id: newMember.id,
          description: `Mendaftarkan anggota baru ${newMember.id} (${newMember.name})`,
          new_data: insertPayload,
          created_at: new Date().toISOString(),
        };
        await supabase.from('audit_logs').insert([auditPayload]);
      }
    } catch {}

    return {
      success: true,
      message: `Anggota baru ${newMember.name} (${newMember.id}) berhasil didaftarkan di database.`,
      data: mapSupabaseMemberToMember(data || insertPayload),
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
 * Menghapus anggota beserta seluruh data historis terkait secara permanen dari Supabase
 * (simpanan, pinjaman, jadwal angsuran, pembayaran angsuran, mutasi kas terkait, dan tautan profil).
 * Khusus Super Admin.
 */
export interface DeleteMemberResult {
  success: boolean;
  message: string;
  error?: string;
  accountWarning?: string;
}

export async function deleteMemberFromSupabase(
  memberId: string,
  currentUser?: AuthUser | null
): Promise<DeleteMemberResult> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang menghapus data anggota.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  const cleanMemberId = memberId?.trim();
  if (!cleanMemberId) {
    return {
      success: false,
      message: 'ID Anggota tidak valid.',
      error: 'INVALID_MEMBER_ID',
    };
  }

  if (currentUser?.memberId && currentUser.memberId.toLowerCase() === cleanMemberId.toLowerCase()) {
    return {
      success: false,
      message: 'Tidak diperbolehkan menghapus akun keanggotaan Anda sendiri saat sedang aktif login.',
      error: 'CANNOT_DELETE_SELF',
    };
  }

  try {
    // 1. Pastikan anggota ada di database
    const { data: existingMember, error: fetchErr } = await supabase
      .from('members')
      .select('id, name')
      .eq('id', cleanMemberId)
      .maybeSingle();

    if (fetchErr) {
      return {
        success: false,
        message: `Gagal memeriksa data anggota di server: ${fetchErr.message}`,
        error: fetchErr.message,
      };
    }

    if (!existingMember) {
      return {
        success: false,
        message: `Data anggota ${cleanMemberId} tidak ditemukan di database.`,
        error: 'MEMBER_NOT_FOUND',
      };
    }

    // 2. Kumpulkan seluruh ID transaksi historis anggota (simpanan, pinjaman, angsuran)
    const [loansRes, memberRepaymentsRes, savingsRes] = await Promise.all([
      supabase.from('loans').select('id').eq('member_id', cleanMemberId),
      supabase.from('loan_repayments').select('id').eq('member_id', cleanMemberId),
      supabase.from('savings_transactions').select('id').eq('member_id', cleanMemberId),
    ]);

    if (loansRes.error) {
      return {
        success: false,
        message: `Gagal membaca riwayat pinjaman anggota: ${loansRes.error.message}`,
        error: loansRes.error.message,
      };
    }
    if (memberRepaymentsRes.error) {
      return {
        success: false,
        message: `Gagal membaca riwayat angsuran anggota: ${memberRepaymentsRes.error.message}`,
        error: memberRepaymentsRes.error.message,
      };
    }
    if (savingsRes.error) {
      return {
        success: false,
        message: `Gagal membaca riwayat simpanan anggota: ${savingsRes.error.message}`,
        error: savingsRes.error.message,
      };
    }

    const loanIds = (loansRes.data || []).map((r: any) => String(r.id)).filter(Boolean);
    const savingsIds = (savingsRes.data || []).map((r: any) => String(r.id)).filter(Boolean);
    const repaymentIdSet = new Set<string>(
      (memberRepaymentsRes.data || []).map((r: any) => String(r.id)).filter(Boolean)
    );

    if (loanIds.length > 0) {
      const { data: loanRepsData } = await supabase
        .from('loan_repayments')
        .select('id')
        .in('loan_id', loanIds);
      for (const r of loanRepsData || []) {
        if (r?.id) repaymentIdSet.add(String(r.id));
      }
    }

    const repaymentIds = Array.from(repaymentIdSet);

    // 3. Hapus seluruh mutasi kas terkait (pencairan/admin pinjaman, angsuran, berjangka, pengembalian keluar)
    const allReferenceIds = Array.from(
      new Set<string>([...loanIds, ...repaymentIds, ...savingsIds, cleanMemberId])
    );

    for (let i = 0; i < allReferenceIds.length; i += 100) {
      const chunk = allReferenceIds.slice(i, i + 100);
      const { error: cfErr } = await supabase
        .from('cash_flow_records')
        .delete()
        .in('reference_id', chunk);
      if (cfErr) {
        return {
          success: false,
          message: `Gagal menghapus mutasi kas terkait anggota: ${cfErr.message}`,
          error: cfErr.message,
        };
      }
    }

    const { error: cfExitErr } = await supabase
      .from('cash_flow_records')
      .delete()
      .ilike('reference_id', `KELUAR-${cleanMemberId}-%`);
    if (cfExitErr) {
      return {
        success: false,
        message: `Gagal menghapus mutasi kas keluar anggota: ${cfExitErr.message}`,
        error: cfExitErr.message,
      };
    }

    // 4. Hapus jadwal angsuran, pembayaran angsuran, dan pinjaman
    if (loanIds.length > 0) {
      const { error: schedErr } = await supabase
        .from('loan_schedules')
        .delete()
        .in('loan_id', loanIds);
      if (schedErr) {
        return {
          success: false,
          message: `Gagal menghapus jadwal angsuran pinjaman anggota: ${schedErr.message}`,
          error: schedErr.message,
        };
      }

      const { error: repByLoanErr } = await supabase
        .from('loan_repayments')
        .delete()
        .in('loan_id', loanIds);
      if (repByLoanErr) {
        return {
          success: false,
          message: `Gagal menghapus pembayaran angsuran anggota: ${repByLoanErr.message}`,
          error: repByLoanErr.message,
        };
      }
    }

    const { error: repByMemberErr } = await supabase
      .from('loan_repayments')
      .delete()
      .eq('member_id', cleanMemberId);
    if (repByMemberErr) {
      return {
        success: false,
        message: `Gagal menghapus data angsuran anggota: ${repByMemberErr.message}`,
        error: repByMemberErr.message,
      };
    }

    if (loanIds.length > 0) {
      // Lepas relasi self-referencing Top Up agar penghapusan baris pinjaman tidak terblokir FK
      await supabase
        .from('loans')
        .update({ parent_loan_id: null, topped_up_by_loan_id: null })
        .eq('member_id', cleanMemberId);

      const { error: loansDelErr } = await supabase
        .from('loans')
        .delete()
        .eq('member_id', cleanMemberId);
      if (loansDelErr) {
        return {
          success: false,
          message: `Gagal menghapus riwayat pinjaman anggota: ${loansDelErr.message}`,
          error: loansDelErr.message,
        };
      }
    }

    // 5. Hapus seluruh transaksi simpanan anggota
    const { error: savDelErr } = await supabase
      .from('savings_transactions')
      .delete()
      .eq('member_id', cleanMemberId);
    if (savDelErr) {
      return {
        success: false,
        message: `Gagal menghapus riwayat simpanan anggota: ${savDelErr.message}`,
        error: savDelErr.message,
      };
    }

    // 6. Hapus akun login Supabase Auth & baris profil di tabel profiles agar hilang dari Manajemen Role Pengguna
    let accountDeleted = false;
    let accountWarning: string | undefined;
    try {
      const accountDelRes = await deleteMemberLoginAccount(cleanMemberId, currentUser);
      accountDeleted = accountDelRes.deletedProfileCount > 0;
      accountWarning = accountDelRes.warning;
    } catch (profErr: any) {
      console.warn('Peringatan: gagal menghapus akun login anggota:', profErr);
      accountWarning = profErr?.message;
    }

    // 7. Bersihkan jejak audit_logs milik anggota ini (best-effort jika policy mengizinkan)
    try {
      const entityIdsToClean = Array.from(
        new Set<string>([cleanMemberId, ...savingsIds, ...loanIds, ...repaymentIds])
      );
      for (let i = 0; i < entityIdsToClean.length; i += 100) {
        const chunk = entityIdsToClean.slice(i, i + 100);
        await supabase.from('audit_logs').delete().in('entity_id', chunk);
      }
    } catch (auditErr) {
      console.warn('Peringatan: jejak audit_logs tidak dihapus:', auditErr);
    }

    // 8. Hapus data utama anggota dari tabel members
    const { data: deletedMemberRows, error: memberDelErr } = await supabase
      .from('members')
      .delete()
      .eq('id', cleanMemberId)
      .select('id');

    if (memberDelErr) {
      return {
        success: false,
        message: `Gagal menghapus data anggota dari tabel members: ${memberDelErr.message}`,
        error: memberDelErr.message,
      };
    }

    if (!deletedMemberRows || deletedMemberRows.length === 0) {
      return {
        success: false,
        message:
          'Penghapusan data anggota ditolak oleh kebijakan akses database (RLS) atau data sudah terhapus.',
        error: 'DELETE_NOT_PERMITTED',
      };
    }

    return {
      success: true,
      message: `Anggota ${existingMember.name} (${cleanMemberId}) beserta seluruh riwayat simpanan, pinjaman, angsuran, mutasi kas${accountDeleted ? ', serta akun login & profil pengguna' : ''} telah dihapus permanen.${accountWarning ? ` Catatan: ${accountWarning}` : ''}`,
      accountWarning,
    };
  } catch (err: any) {
    console.error('Terjadi pengecualian saat menghapus anggota:', err);
    return {
      success: false,
      message: `Terjadi kendala jaringan saat menghapus anggota: ${err.message || 'Koneksi gagal'}`,
      error: err.message,
    };
  }
}

