import { createClient } from '@supabase/supabase-js';
import { AuthUser, BusinessUnitId, Member, UserProfileRecord, UserRole } from '../types';
import { supabase, cleanSupabaseUrl, supabasePublishableKey, isSupabaseConfigured } from '../lib/supabase';
import { isSuperAdmin, normalizeRole, ROLE_TO_MANAGED_UNIT } from './permissions';
import { sanitizeUuid } from './storage';

/**
 * Konversi nomor anggota atau username menjadi email internal Supabase Auth.
 * Format: nomor anggota -> lowercase -> @bjsdigital.local
 * Contoh: BJS-001 -> bjs-001@bjsdigital.local, pengurus -> pengurus@bjsdigital.local
 */
export function mapUsernameToEmail(usernameInput: string): string {
  const clean = usernameInput.trim().toLowerCase();
  if (clean.includes('@')) {
    return clean;
  }
  return `${clean}@bjsdigital.local`;
}

export function getLoginEmailCandidates(usernameInput: string): string[] {
  const clean = usernameInput.trim().toLowerCase();
  if (!clean) return [];
  if (clean.includes('@')) {
    return [clean];
  }
  return [`${clean}@bjsdigital.local`, `${clean}@bjsdigital.id`];
}

/**
 * Mengambil data profil dari tabel `profiles` berdasarkan Supabase Auth User ID
 */
export async function fetchUserProfile(
  userId: string,
  defaultUsername?: string,
  fallbackEmail?: string
): Promise<AuthUser | null> {
  try {
    const { data: profile, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      console.warn('Gagal memuat profil pengguna dari tabel profiles:', error.message);
    }

    if (profile) {
      const role: UserRole = normalizeRole(profile.role);
      const isActive = profile.is_active !== false;
      const rawProfileMemberId = profile.member_id || profile.memberId || undefined;
      const resolvedMemberId = rawProfileMemberId
        ? String(rawProfileMemberId)
        : role === 'anggota' && defaultUsername
        ? defaultUsername
        : undefined;
      const memberIdForDisplay = resolvedMemberId || defaultUsername || '';
      const name = profile.name || profile.full_name || profile.nama || memberIdForDisplay || 'Pengguna BJS';
      const unitKerja = profile.unit_kerja || profile.unitKerja || profile.job || undefined;
      const managedUnit = (profile.managed_unit || ROLE_TO_MANAGED_UNIT[role] || null) as BusinessUnitId | null;
      const mustChangePassword = Boolean(profile.must_change_password ?? profile.mustChangePassword);

      const emailUsername = fallbackEmail ? fallbackEmail.split('@')[0] : undefined;

      return {
        id: userId,
        username: resolvedMemberId || defaultUsername || emailUsername || 'bjs-user',
        name,
        role,
        memberId: resolvedMemberId,
        unitKerja,
        managedUnit,
        isActive,
        mustChangePassword,
        email: fallbackEmail,
      };
    }

    // Jika baris profil belum ditemukan di tabel profiles, buat fallback AuthUser dari informasi sesi
    const derivedUsername =
      defaultUsername || (fallbackEmail ? fallbackEmail.split('@')[0] : 'bjs-user');
    const isPengurus =
      derivedUsername.toLowerCase() === 'pengurus' || derivedUsername.toLowerCase() === 'admin';

    return {
      id: userId,
      username: derivedUsername,
      name: isPengurus ? 'Pengurus Koperasi BJS' : derivedUsername.toUpperCase(),
      role: isPengurus ? 'pengurus' : 'anggota',
      memberId: isPengurus ? undefined : derivedUsername.toUpperCase(),
      managedUnit: null,
      isActive: true,
      mustChangePassword: true,
      email: fallbackEmail,
    };
  } catch (e) {
    console.error('Terjadi kesalahan saat memuat profil:', e);
    return null;
  }
}

/**
 * Fungsi login utama menggunakan Supabase Auth (signInWithPassword).
 * Mendukung login Anggota (nomor registrasi BJS-xxx), Super Admin, Admin SP, dan Manajer Unit.
 */
export async function authenticateUser(
  usernameInput: string,
  passwordInput: string,
  _members?: Member[]
): Promise<{ success: boolean; user?: AuthUser; error?: string }> {
  const cleanUser = usernameInput.trim();
  if (!cleanUser) {
    return {
      success: false,
      error: 'Silakan masukkan Nama Pengguna atau Nomor Registrasi Anggota.',
    };
  }
  if (!passwordInput) {
    return {
      success: false,
      error: 'Silakan masukkan kata sandi.',
    };
  }
  if (!isSupabaseConfigured) {
    return {
      success: false,
      error:
        'Konfigurasi server autentikasi (VITE_SUPABASE_URL & VITE_SUPABASE_PUBLISHABLE_KEY) belum terbaca. Pastikan sudah diatur di pengaturan aplikasi lalu muat ulang.',
    };
  }

  const emailCandidates = getLoginEmailCandidates(cleanUser);

  try {
    let authData: { user: any } | null = null;
    let lastError: any = null;

    for (let i = 0; i < emailCandidates.length; i++) {
      const candidateEmail = emailCandidates[i];
      const { data, error } = await supabase.auth.signInWithPassword({
        email: candidateEmail,
        password: passwordInput,
      });

      if (!error && data?.user) {
        authData = data;
        lastError = null;
        break;
      }

      lastError = error;
      const errMsg = (error?.message || '').toLowerCase();
      const isCredentialMismatch =
        errMsg.includes('invalid login credentials') ||
        errMsg.includes('invalid_grant') ||
        errMsg.includes('user not found');

      if (!isCredentialMismatch || i === emailCandidates.length - 1) {
        break;
      }
    }

    if (lastError) {
      const msg = (lastError.message || '').toLowerCase();
      if (
        msg.includes('invalid login credentials') ||
        msg.includes('invalid_grant') ||
        msg.includes('user not found')
      ) {
        return {
          success: false,
          error: 'Nomor anggota / username atau kata sandi tidak sesuai. Silakan periksa kembali.',
        };
      }
      if (msg.includes('email not confirmed')) {
        return {
          success: false,
          error: 'Akun belum dikonfirmasi. Silakan hubungi pengurus koperasi.',
        };
      }
      if (
        msg.includes('failed to fetch') ||
        msg.includes('network') ||
        msg.includes('timeout')
      ) {
        return {
          success: false,
          error:
            'Gagal terhubung ke server autentikasi. Pastikan koneksi internet stabil dan project Supabase Anda dalam keadaan aktif (tidak paused).',
        };
      }

      console.warn('Supabase Auth response details:', {
        status: lastError.status,
        name: lastError.name,
        message: lastError.message,
      });

      return {
        success: false,
        error: 'Autentikasi gagal. Silakan periksa kembali data login Anda.',
      };
    }

    const data = authData;
    if (!data?.user) {
      return {
        success: false,
        error: 'Data pengguna tidak ditemukan setelah proses autentikasi berhasil.',
      };
    }

    // Ambil profile dari database Supabase
    const userProfile = await fetchUserProfile(data.user.id, cleanUser, data.user.email);
    if (userProfile) {
      if (userProfile.isActive === false) {
        await supabase.auth.signOut();
        return {
          success: false,
          error: 'Akun Anda sedang dinonaktifkan oleh Super Admin. Silakan hubungi pengurus koperasi.',
        };
      }
      return { success: true, user: userProfile };
    }

    // Fallback data user
    const fallbackUser: AuthUser = {
      id: data.user.id,
      username: cleanUser,
      name: cleanUser,
      role: cleanUser.toLowerCase().includes('pengurus') ? 'pengurus' : 'anggota',
      managedUnit: null,
      isActive: true,
      mustChangePassword: true,
      email: data.user.email,
    };

    return { success: true, user: fallbackUser };
  } catch (err: any) {
    console.error('Login error:', err);
    return {
      success: false,
      error: 'Terjadi kesalahan sistem saat mencoba masuk. Silakan coba kembali sesaat lagi.',
    };
  }
}

/**
 * Mengubah kata sandi pengguna di Supabase Auth dan memperbarui flag `must_change_password` di tabel `profiles`.
 */
export async function changeUserPassword(
  currentUser: AuthUser,
  oldPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  if (!newPassword || newPassword.length < 6) {
    return {
      success: false,
      error: 'Kata sandi baru minimal harus 6 karakter.',
    };
  }

  try {
    const email = currentUser.email || mapUsernameToEmail(currentUser.username);
    const { error: verifyErr } = await supabase.auth.signInWithPassword({
      email,
      password: oldPassword,
    });

    if (verifyErr) {
      return {
        success: false,
        error: 'Kata sandi saat ini tidak cocok. Silakan periksa kembali.',
      };
    }

    const { error: updateErr } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateErr) {
      return {
        success: false,
        error: 'Gagal memperbarui kata sandi di server: ' + updateErr.message,
      };
    }

    if (currentUser.id) {
      const { error: profileErr } = await supabase
        .from('profiles')
        .update({ must_change_password: false })
        .eq('id', currentUser.id);

      if (profileErr) {
        console.warn('Gagal memperbarui status must_change_password pada profil:', profileErr.message);
      }
    }

    return { success: true };
  } catch (err: any) {
    console.error('Error changing user password:', err);
    return {
      success: false,
      error: 'Terjadi kesalahan saat memperbarui kata sandi. Silakan coba lagi.',
    };
  }
}

/**
 * Mengambil seluruh profil pengguna untuk dikelola Super Admin.
 */
export async function fetchAllUserProfiles(
  currentUser?: AuthUser | null
): Promise<{ profiles: UserProfileRecord[]; error: string | null }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      profiles: [],
      error: 'Akses ditolak: Hanya Super Admin yang dapat melihat daftar hak akses pengguna.',
    };
  }

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, role, member_id, name, unit_kerja, managed_unit, is_active, must_change_password, created_at, updated_at')
      .order('role', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      return { profiles: [], error: error.message };
    }

    const profiles: UserProfileRecord[] = (data || []).map((row: any) => ({
      id: row.id,
      role: normalizeRole(row.role),
      memberId: row.member_id || null,
      name: row.name || row.member_id || 'Pengguna BJS',
      unitKerja: row.unit_kerja || null,
      managedUnit: row.managed_unit || null,
      isActive: row.is_active !== false,
      mustChangePassword: Boolean(row.must_change_password),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    return { profiles, error: null };
  } catch (err: any) {
    return { profiles: [], error: err.message || 'Gagal memuat profil pengguna.' };
  }
}

/**
 * Memperbarui role, unit kelola, nama, atau status aktif akun pada tabel `profiles` (khusus Super Admin).
 */
export async function updateUserProfileAssignment(
  targetProfile: UserProfileRecord,
  updates: {
    name: string;
    role: UserRole;
    managedUnit: BusinessUnitId | null;
    isActive: boolean;
    mustChangePassword: boolean;
    unitKerja?: string | null;
  },
  currentUser?: AuthUser | null
): Promise<{ success: boolean; message: string; error?: string }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang mengubah role atau status akun.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  // Cegah Super Admin menonaktifkan atau menurunkan role akunnya sendiri secara tidak sengaja
  if (currentUser?.id === targetProfile.id) {
    if (!updates.isActive) {
      return {
        success: false,
        message: 'Tidak diperbolehkan menonaktifkan akun Super Admin yang sedang Anda gunakan.',
        error: 'CANNOT_DEACTIVATE_SELF',
      };
    }
    if (updates.role !== 'super_admin' && updates.role !== 'pengurus') {
      return {
        success: false,
        message: 'Tidak diperbolehkan menurunkan role akun Super Admin yang sedang aktif.',
        error: 'CANNOT_DEMOTE_SELF',
      };
    }
  }

  // Validasi keselarasan role <-> managedUnit untuk pengelola unit usaha
  const expectedUnit = ROLE_TO_MANAGED_UNIT[updates.role] || null;
  const finalManagedUnit = expectedUnit ?? (updates.role === 'super_admin' || updates.role === 'pengurus' || updates.role === 'admin_sp' || updates.role === 'anggota' ? null : updates.managedUnit);

  try {
    const payload = {
      name: updates.name.trim() || targetProfile.name,
      role: updates.role,
      managed_unit: finalManagedUnit,
      is_active: updates.isActive,
      must_change_password: updates.mustChangePassword,
      unit_kerja: updates.unitKerja !== undefined ? updates.unitKerja : targetProfile.unitKerja || null,
    };

    const { error } = await supabase
      .from('profiles')
      .update(payload)
      .eq('id', targetProfile.id);

    if (error) {
      return {
        success: false,
        message: `Gagal memperbarui hak akses pengguna: ${error.message}`,
        error: error.message,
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
            action: 'UPDATE_USER_ROLE',
            entity_type: 'profiles',
            entity_id: targetProfile.id,
            description: `Mengubah hak akses ${targetProfile.name} (${targetProfile.role} -> ${updates.role}, unit: ${finalManagedUnit || '-'}, aktif: ${updates.isActive})`,
            old_data: {
              name: targetProfile.name,
              role: targetProfile.role,
              managed_unit: targetProfile.managedUnit || null,
              is_active: targetProfile.isActive,
              must_change_password: targetProfile.mustChangePassword,
            },
            new_data: payload,
            created_at: new Date().toISOString(),
          },
        ]);
      }
    } catch (auditErr) {
      console.warn('Gagal mencatat audit log perubahan role:', auditErr);
    }

    return {
      success: true,
      message: `Hak akses dan profil "${payload.name}" berhasil diperbarui.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err.message || 'Kendala jaringan saat memperbarui profil.',
      error: err.message,
    };
  }
}

/**
 * Mereset kata sandi sementara pengguna lain melalui Supabase Edge Function `reset-member-password`
 * (khusus Super Admin). Otomatis mengaktifkan `must_change_password` agar anggota langsung
 * membuat kata sandi baru saat login berikutnya.
 */
export async function adminResetUserPassword(
  targetProfile: UserProfileRecord,
  temporaryPassword: string,
  mustChangePassword: boolean,
  currentUser?: AuthUser | null
): Promise<{ success: boolean; message: string; error?: string }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang mereset kata sandi pengguna.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  if (currentUser?.id === targetProfile.id) {
    return {
      success: false,
      message: 'Gunakan tombol "Ganti Sandi" di header atau sidebar untuk mengubah sandi Anda sendiri.',
      error: 'CANNOT_RESET_SELF',
    };
  }

  const cleanPass = temporaryPassword.trim();
  if (cleanPass.length < 6) {
    return {
      success: false,
      message: 'Kata sandi sementara minimal harus 6 karakter.',
      error: 'INVALID_PASSWORD_LENGTH',
    };
  }

  try {
    const { data, error } = await supabase.functions.invoke('reset-member-password', {
      body: {
        targetUserId: targetProfile.id,
        temporaryPassword: cleanPass,
        mustChangePassword,
      },
    });

    if (error) {
      const rawMsg = error.message || '';
      const isNotDeployed =
        rawMsg.toLowerCase().includes('failed to send') ||
        rawMsg.toLowerCase().includes('404') ||
        rawMsg.toLowerCase().includes('not found');
      return {
        success: false,
        message: isNotDeployed
          ? 'Edge Function "reset-member-password" belum terpasang di project Supabase Anda. Silakan deploy fungsi tersebut terlebih dahulu melalui Supabase Dashboard.'
          : `Gagal mereset kata sandi: ${rawMsg}`,
        error: rawMsg,
      };
    }

    if (data && data.success === false) {
      return {
        success: false,
        message: data.message || 'Gagal mereset kata sandi pengguna.',
        error: data.message,
      };
    }

    return {
      success: true,
      message:
        data?.message ||
        `Kata sandi sementara untuk "${targetProfile.name}" berhasil diatur.${mustChangePassword ? ' Anggota akan diminta mengganti sandi saat login berikutnya.' : ''}`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Terjadi kesalahan saat menghubungi layanan reset kata sandi.',
      error: err?.message,
    };
  }
}

function isEdgeFunctionUnavailableError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = err?.context?.status ?? err?.status;
  return (
    status === 404 ||
    err?.name === 'FunctionsFetchError' ||
    msg.includes('failed to send') ||
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('relay error')
  );
}

function isRpcMissingError(err: any): boolean {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

async function callManageMemberAccountRpc(params: {
  action: 'create' | 'delete';
  memberId: string;
  name?: string;
  unitKerja?: string | null;
  password?: string;
  mustChangePassword?: boolean;
}): Promise<{
  rpcMissing?: boolean;
  success: boolean;
  deletedCount?: number;
  message: string;
  error?: string;
}> {
  const { data, error } = await supabase.rpc('admin_manage_member_account', {
    p_action: params.action,
    p_member_id: params.memberId,
    p_name: params.name ?? null,
    p_unit_kerja: params.unitKerja ?? null,
    p_password: params.password ?? null,
    p_must_change_password: params.mustChangePassword ?? true,
  });

  if (error) {
    if (isRpcMissingError(error)) {
      return {
        rpcMissing: true,
        success: false,
        message: error.message,
        error: error.code || error.message,
      };
    }
    return {
      success: false,
      message: error.message,
      error: error.message,
    };
  }

  if (data && typeof data === 'object') {
    return {
      success: Boolean((data as any).success),
      deletedCount: Number((data as any).deletedCount) || 0,
      message: String((data as any).message || ''),
      error: (data as any).success ? undefined : String((data as any).message || ''),
    };
  }

  return {
    success: true,
    message: 'Operasi akun anggota berhasil dijalankan.',
  };
}

async function fallbackSignUpMemberAccount(params: {
  memberId: string;
  name: string;
  unitKerja?: string | null;
  password: string;
  mustChangePassword: boolean;
}): Promise<{ success: boolean; message: string; error?: string }> {
  const cleanMemberId = params.memberId.trim().toUpperCase();
  const cleanName = params.name.trim() || cleanMemberId;
  // Gunakan domain .id untuk signUp publik karena GoTrue Supabase menolak TLD .local pada endpoint signup publik
  const email = `${cleanMemberId.toLowerCase()}@bjsdigital.id`;

  if (!supabasePublishableKey || cleanSupabaseUrl.includes('placeholder.supabase.co')) {
    return {
      success: false,
      message: 'Konfigurasi Supabase belum lengkap untuk membuat akun login.',
      error: 'SUPABASE_NOT_CONFIGURED',
    };
  }

  // Cek lebih dulu apakah profil sudah ada
  const { data: existingProfile } = await supabase
    .from('profiles')
    .select('id')
    .ilike('member_id', cleanMemberId)
    .maybeSingle();

  if (existingProfile?.id) {
    return {
      success: true,
      message: `Akun login untuk ${cleanMemberId} sudah terdaftar di Manajemen Role Pengguna.`,
    };
  }

  // Gunakan client terisolasi agar sesi Super Admin yang sedang login tidak tertimpa
  const memoryStorage: Record<string, string> = {};
  const ephemeralClient = createClient(cleanSupabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storage: {
        getItem: (key) => memoryStorage[key] ?? null,
        setItem: (key, val) => {
          memoryStorage[key] = val;
        },
        removeItem: (key) => {
          delete memoryStorage[key];
        },
      },
    },
  });

  let targetUserId: string | null = null;
  let hasActiveSession = false;
  let isEmailConfirmed = false;

  const { data: signUpData, error: signUpErr } = await ephemeralClient.auth.signUp({
    email,
    password: params.password,
    options: {
      data: {
        member_id: cleanMemberId,
        name: cleanName,
        role: 'anggota',
        unit_kerja: params.unitKerja || null,
      },
    },
  });

  if (signUpErr) {
    const rawMsg = signUpErr.message || 'Gagal mendaftarkan akun login anggota.';
    const lowerMsg = rawMsg.toLowerCase();

    if (lowerMsg.includes('already') || lowerMsg.includes('registered') || lowerMsg.includes('exists')) {
      const { data: signInData, error: signInErr } = await ephemeralClient.auth.signInWithPassword({
        email,
        password: params.password,
      });
      if (!signInErr && signInData?.user?.id) {
        targetUserId = signInData.user.id;
        hasActiveSession = Boolean(signInData.session?.access_token);
        isEmailConfirmed = true;
      } else {
        return {
          success: false,
          message: `Email internal ${email} sudah terdaftar di Auth tetapi belum ada di tabel profiles. Deploy Edge Function "manage-member-account" untuk menyinkronkan akun ini.`,
          error: rawMsg,
        };
      }
    } else {
      return {
        success: false,
        message: `Edge Function "manage-member-account" belum terpasang di Supabase dan pendaftaran langsung ditolak (${rawMsg}). Silakan deploy Edge Function "manage-member-account" di Supabase Dashboard.`,
        error: rawMsg,
      };
    }
  } else {
    targetUserId = signUpData?.user?.id || null;
    hasActiveSession = Boolean(signUpData?.session?.access_token);
    isEmailConfirmed = Boolean(
      signUpData?.session?.access_token ||
        signUpData?.user?.email_confirmed_at ||
        (signUpData?.user as any)?.confirmed_at
    );
  }

  if (!targetUserId) {
    return {
      success: false,
      message: 'Pendaftaran Auth tidak mengembalikan ID pengguna.',
      error: 'MISSING_USER_ID',
    };
  }

  const profileRow = {
    id: targetUserId,
    role: 'anggota' as const,
    member_id: cleanMemberId,
    name: cleanName,
    unit_kerja: params.unitKerja || null,
    managed_unit: null,
    is_active: true,
    must_change_password: params.mustChangePassword,
  };

  // Pastikan baris di tabel profiles tersedia dan lengkap
  const { data: profileAfterTrigger } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', targetUserId)
    .maybeSingle();

  let profileError: string | null = null;

  if (!profileAfterTrigger?.id) {
    const { error: adminUpsertErr } = await supabase
      .from('profiles')
      .upsert(profileRow, { onConflict: 'id' });

    if (adminUpsertErr) {
      if (hasActiveSession) {
        const { error: selfUpsertErr } = await ephemeralClient
          .from('profiles')
          .upsert(profileRow, { onConflict: 'id' });
        if (selfUpsertErr) {
          profileError = selfUpsertErr.message;
        }
      } else {
        profileError = adminUpsertErr.message;
      }
    }
  } else {
    const { error: adminUpdateErr } = await supabase
      .from('profiles')
      .update({
        member_id: cleanMemberId,
        name: cleanName,
        unit_kerja: params.unitKerja || null,
        must_change_password: params.mustChangePassword,
      })
      .eq('id', targetUserId);

    if (adminUpdateErr && hasActiveSession) {
      await ephemeralClient
        .from('profiles')
        .update({
          member_id: cleanMemberId,
          name: cleanName,
          unit_kerja: params.unitKerja || null,
          must_change_password: params.mustChangePassword,
        })
        .eq('id', targetUserId);
    }
  }

  if (profileError) {
    return {
      success: false,
      message: `Akun Auth berhasil dibuat (${email}), tetapi penulisan tabel profiles diblokir RLS (${profileError}). Deploy Edge Function "manage-member-account" atau izinkan Super Admin INSERT ke tabel profiles.`,
      error: profileError,
    };
  }

  return {
    success: true,
    message: isEmailConfirmed
      ? `Akun login anggota ${cleanName} (${cleanMemberId}) berhasil dibuat.`
      : `Akun ${cleanName} (${cleanMemberId}) dibuat, namun pengaturan "Confirm Email" Supabase masih aktif — nonaktifkan Confirm Email di Authentication > Providers > Email atau deploy Edge Function "manage-member-account" agar anggota langsung bisa login.`,
  };
}

/**
 * Membuat akun login Supabase Auth + profil `profiles` untuk anggota baru/eksisting (khusus Super Admin).
 */
export async function createMemberLoginAccount(
  params: {
    memberId: string;
    name: string;
    unitKerja?: string | null;
    password: string;
    mustChangePassword?: boolean;
  },
  currentUser?: AuthUser | null
): Promise<{ success: boolean; message: string; error?: string; needsBackendSetup?: boolean }> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang membuat akun anggota.',
      error: 'UNAUTHORIZED_ROLE',
    };
  }

  const cleanPass = (params.password || '').trim();
  if (cleanPass.length < 6) {
    return {
      success: false,
      message: 'Kata sandi awal minimal harus 6 karakter.',
      error: 'INVALID_PASSWORD_LENGTH',
    };
  }

  const tryRpcAndFallback = async (): Promise<{
    success: boolean;
    message: string;
    error?: string;
    needsBackendSetup?: boolean;
  }> => {
    const rpcRes = await callManageMemberAccountRpc({
      action: 'create',
      memberId: params.memberId,
      name: params.name,
      unitKerja: params.unitKerja || null,
      password: cleanPass,
      mustChangePassword: params.mustChangePassword !== false,
    });

    if (!rpcRes.rpcMissing) {
      return {
        success: rpcRes.success,
        message: rpcRes.message,
        error: rpcRes.error,
      };
    }

    const fallbackRes = await fallbackSignUpMemberAccount({
      ...params,
      password: cleanPass,
      mustChangePassword: params.mustChangePassword !== false,
    });
    return {
      ...fallbackRes,
      needsBackendSetup: !fallbackRes.success,
    };
  };

  try {
    const { data, error } = await supabase.functions.invoke('manage-member-account', {
      body: {
        action: 'create',
        memberId: params.memberId,
        name: params.name,
        unitKerja: params.unitKerja || null,
        password: cleanPass,
        mustChangePassword: params.mustChangePassword !== false,
      },
    });

    if (error) {
      if (isEdgeFunctionUnavailableError(error)) {
        return await tryRpcAndFallback();
      }
      return {
        success: false,
        message: `Gagal membuat akun login anggota: ${error.message}`,
        error: error.message,
      };
    }

    if (data && data.success === false) {
      return {
        success: false,
        message: data.message || 'Gagal membuat akun login anggota.',
        error: data.message,
      };
    }

    return {
      success: true,
      message:
        data?.message ||
        `Akun login untuk ${params.name} (${params.memberId}) berhasil dibuat dan masuk ke Manajemen Role Pengguna.`,
    };
  } catch (err: any) {
    if (isEdgeFunctionUnavailableError(err)) {
      return await tryRpcAndFallback();
    }
    return {
      success: false,
      message: err?.message || 'Terjadi kesalahan saat membuat akun login anggota.',
      error: err?.message,
    };
  }
}

/**
 * Membuat akun login secara massal untuk anggota yang sudah terdaftar di tabel `members`
 * tetapi belum memiliki baris di `profiles`.
 */
export async function createMemberLoginAccountsBatch(
  items: Array<{ memberId: string; name: string; unitKerja?: string | null }>,
  defaultPassword: string,
  mustChangePassword: boolean,
  currentUser?: AuthUser | null
): Promise<{
  success: boolean;
  createdCount: number;
  failedCount: number;
  message: string;
  needsBackendSetup?: boolean;
}> {
  if (!isSuperAdmin(currentUser)) {
    return {
      success: false,
      createdCount: 0,
      failedCount: items.length,
      message: 'Akses ditolak: Hanya Super Admin yang berwenang membuat akun anggota.',
    };
  }

  const cleanPass = defaultPassword.trim();
  if (cleanPass.length < 6) {
    return {
      success: false,
      createdCount: 0,
      failedCount: items.length,
      message: 'Kata sandi awal minimal harus 6 karakter.',
    };
  }

  let createdCount = 0;
  let failedCount = 0;
  let lastErrorMessage = '';
  let confirmWarning = '';
  let needsBackendSetup = false;

  const chunkSize = 10;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const { data, error } = await supabase.functions.invoke('manage-member-account', {
      body: {
        action: 'create_batch',
        members: chunk,
        password: cleanPass,
        mustChangePassword,
      },
    });

    if (error) {
      if (isEdgeFunctionUnavailableError(error)) {
        let rpcAvailable = true;

        for (let idx = 0; idx < chunk.length; idx++) {
          const item = chunk[idx];

          if (rpcAvailable) {
            const rpcRes = await callManageMemberAccountRpc({
              action: 'create',
              memberId: item.memberId,
              name: item.name,
              unitKerja: item.unitKerja,
              password: cleanPass,
              mustChangePassword,
            });

            if (!rpcRes.rpcMissing) {
              if (rpcRes.success) createdCount += 1;
              else {
                failedCount += 1;
                lastErrorMessage = rpcRes.message;
              }
              continue;
            }
            rpcAvailable = false;
          }

          const singleRes = await fallbackSignUpMemberAccount({
            memberId: item.memberId,
            name: item.name,
            unitKerja: item.unitKerja,
            password: cleanPass,
            mustChangePassword,
          });

          if (singleRes.success) {
            createdCount += 1;
            if (singleRes.message.includes('Confirm Email') && !confirmWarning) {
              confirmWarning =
                ' Catatan: pengaturan "Confirm Email" Supabase masih aktif — nonaktifkan Confirm Email di Authentication > Providers > Email atau jalankan Script SQL Setup agar anggota bisa langsung login.';
            }
          } else {
            const remainingInChunk = chunk.length - idx;
            const remainingAfterChunk = items.length - (i + chunk.length);
            const lowerMsg = (singleRes.message || '').toLowerCase();
            if (
              lowerMsg.includes('rate limit') ||
              lowerMsg.includes('signups not allowed') ||
              lowerMsg.includes('email address')
            ) {
              failedCount += remainingInChunk + remainingAfterChunk;
              needsBackendSetup = true;
              lastErrorMessage =
                'Batas kirim email pendaftaran publik Supabase tercapai (email rate limit exceeded). Jalankan Script SQL Setup (1 kali di Supabase SQL Editor) atau deploy Edge Function "manage-member-account" agar pembuatan akun langsung aktif tanpa batas email.';
              return {
                success: false,
                createdCount,
                failedCount,
                needsBackendSetup: true,
                message: `${createdCount} akun berhasil dibuat, ${failedCount} gagal. ${lastErrorMessage}`,
              };
            }
            failedCount += 1;
            lastErrorMessage = singleRes.message;
            needsBackendSetup = true;
          }
        }
        continue;
      }
      failedCount += chunk.length;
      lastErrorMessage = error.message;
      continue;
    }

    const createdArr = Array.isArray(data?.created) ? data.created : [];
    const failedArr = Array.isArray(data?.failed) ? data.failed : [];
    createdCount += createdArr.length;
    failedCount += failedArr.length;
    if (failedArr.length > 0 && !lastErrorMessage) {
      lastErrorMessage = failedArr[0]?.message || data?.message || '';
    }
  }

  return {
    success: createdCount > 0 && failedCount === 0,
    createdCount,
    failedCount,
    needsBackendSetup,
    message:
      failedCount === 0
        ? `${createdCount} akun login anggota berhasil dibuat dan masuk ke Manajemen Role Pengguna.${confirmWarning}`
        : `${createdCount} akun berhasil dibuat, ${failedCount} gagal.${lastErrorMessage ? ` (${lastErrorMessage})` : ''}${confirmWarning}`,
  };
}

/**
 * Menghapus akun login Auth & profil `profiles` milik anggota saat data keanggotaan dihapus permanen.
 */
export async function deleteMemberLoginAccount(
  memberId: string,
  currentUser?: AuthUser | null
): Promise<{ success: boolean; deletedProfileCount: number; warning?: string }> {
  const cleanMemberId = memberId?.trim().toUpperCase();
  if (!cleanMemberId || !isSuperAdmin(currentUser)) {
    return { success: false, deletedProfileCount: 0 };
  }

  try {
    const { data, error } = await supabase.functions.invoke('manage-member-account', {
      body: {
        action: 'delete',
        memberId: cleanMemberId,
      },
    });

    if (!error && data?.success) {
      return {
        success: true,
        deletedProfileCount: Number(data.deletedCount) || 0,
      };
    }

    if (error && !isEdgeFunctionUnavailableError(error)) {
      return {
        success: false,
        deletedProfileCount: 0,
        warning: error.message,
      };
    }

    if (data && data.success === false) {
      return {
        success: false,
        deletedProfileCount: 0,
        warning: data.message,
      };
    }
  } catch {
    // Lanjut ke fallback RPC atau pembersihan tabel profiles
  }

  // Fallback 1: PostgreSQL RPC admin_manage_member_account (menghapus Auth + profiles penuh)
  try {
    const rpcDelRes = await callManageMemberAccountRpc({
      action: 'delete',
      memberId: cleanMemberId,
    });
    if (!rpcDelRes.rpcMissing) {
      return {
        success: rpcDelRes.success,
        deletedProfileCount: rpcDelRes.deletedCount || 0,
        warning: rpcDelRes.success ? undefined : rpcDelRes.message,
      };
    }
  } catch {
    // Lanjut ke fallback pembersihan tabel profiles langsung
  }

  // Fallback 2 jika Edge Function & SQL RPC belum terpasang:
  // hapus baris di tabel profiles agar hilang dari Manajemen Role Pengguna & lepas FK ke members
  const { data: deletedRows, error: profDelErr } = await supabase
    .from('profiles')
    .delete()
    .ilike('member_id', cleanMemberId)
    .select('id');

  if (profDelErr) {
    await supabase
      .from('profiles')
      .update({ member_id: null, is_active: false })
      .ilike('member_id', cleanMemberId);
    return {
      success: true,
      deletedProfileCount: 0,
      warning:
        'Profil login tidak dapat dihapus langsung dari browser karena RLS; jalankan Script SQL Setup atau deploy Edge Function "manage-member-account" agar akun Auth & profil ikut terhapus penuh.',
    };
  }

  const count = (deletedRows || []).length;
  return {
    success: true,
    deletedProfileCount: count,
    warning:
      count > 0
        ? 'Baris profil dihapus, namun penghapusan akun Auth penuh memerlukan Script SQL Setup atau Edge Function "manage-member-account".'
        : undefined,
  };
}

/**
 * Logout dari Supabase Auth
 */
export async function logoutUser(): Promise<void> {
  try {
    await supabase.auth.signOut();
  } catch (e) {
    console.error('Gagal melakukan sign out dari Supabase:', e);
  }
}

/**
 * Stub kompatibilitas (tidak lagi menyimpan kata sandi atau sesi di localStorage)
 */
export function getCurrentUser(): AuthUser | null {
  return null;
}

export function setCurrentUser(_user: AuthUser | null): void {
  // Disengaja kosong: Sesi dikelola sepenuhnya oleh Supabase Auth
}

export interface OfficialAssignments {
  unitManagers: Partial<Record<BusinessUnitId, string>>;
  adminSpName?: string;
}

/**
 * Mengambil nama pengelola resmi unit usaha & Admin Simpan Pinjam terbaru dari tabel `profiles`
 * (dengan pengayaan nama asli dari tabel `members` berdasarkan `member_id`), agar perubahan role
 * oleh Super Admin langsung terefleksi di seluruh laporan, header unit, dan tanda tangan cetak.
 */
export async function fetchOfficialRoleHolders(
  members?: Member[],
  currentUser?: AuthUser | null
): Promise<OfficialAssignments> {
  const unitManagers: Partial<Record<BusinessUnitId, string>> = {};
  let adminSpName: string | undefined;

  const memberNameMap = new Map<string, string>();
  for (const m of members || []) {
    if (m.id && m.name) {
      memberNameMap.set(m.id.toUpperCase(), m.name);
    }
  }

  const assignRoleHolder = (
    rawRole: string,
    rawManagedUnit: string | null | undefined,
    rawName: string | null | undefined,
    rawMemberId: string | null | undefined
  ) => {
    const role = normalizeRole(rawRole);
    const cleanMemberId = rawMemberId?.trim();
    const memberRealName = cleanMemberId ? memberNameMap.get(cleanMemberId.toUpperCase()) : undefined;
    const trimmedName = rawName?.trim();
    const resolvedName =
      trimmedName && trimmedName !== 'Pengguna BJS' && trimmedName !== cleanMemberId
        ? trimmedName
        : memberRealName || trimmedName || cleanMemberId;

    if (!resolvedName) return;

    if (role === 'admin_sp') {
      if (!adminSpName) adminSpName = resolvedName;
      return;
    }

    const unit = (rawManagedUnit || ROLE_TO_MANAGED_UNIT[role]) as BusinessUnitId | undefined;
    if (unit && !unitManagers[unit]) {
      unitManagers[unit] = resolvedName;
    }
  };

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('role, member_id, name, managed_unit, is_active, updated_at')
      .in('role', [
        'admin_sp',
        'pengurus_apar',
        'pengurus_isi_ulang_apar',
        'pengurus_sembako',
        'pengurus_atribut',
      ])
      .neq('is_active', false)
      .order('updated_at', { ascending: false });

    if (!error && data) {
      for (const row of data as any[]) {
        assignRoleHolder(row.role, row.managed_unit, row.name, row.member_id);
      }
    }
  } catch (err) {
    console.warn('Gagal memuat nama pengelola resmi dari profiles:', err);
  }

  // Fallback langsung dari sesi user aktif jika ia sendiri adalah pejabat unit / Admin SP
  if (currentUser && currentUser.isActive !== false) {
    assignRoleHolder(
      currentUser.role,
      currentUser.managedUnit,
      currentUser.name,
      currentUser.memberId || currentUser.username
    );
  }

  return { unitManagers, adminSpName };
}
