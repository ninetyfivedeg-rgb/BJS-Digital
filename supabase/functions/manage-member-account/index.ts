import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function mapMemberIdToEmail(memberId: string, domain: 'bjsdigital.local' | 'bjsdigital.id' = 'bjsdigital.local'): string {
  const clean = memberId.trim().toLowerCase();
  if (clean.includes('@')) return clean;
  return `${clean}@${domain}`;
}

async function findAuthUserByEmail(
  adminClient: ReturnType<typeof createClient>,
  targetEmail: string
) {
  const normalized = targetEmail.trim().toLowerCase();
  let page = 1;
  const perPage = 1000;

  while (true) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
    if (error || !data?.users?.length) break;
    const match = data.users.find(
      (u) => (u.email || '').trim().toLowerCase() === normalized
    );
    if (match) return match;
    if (data.users.length < perPage) break;
    page += 1;
  }

  return null;
}

async function ensureMemberAccount(
  adminClient: ReturnType<typeof createClient>,
  params: {
    memberId: string;
    name: string;
    unitKerja?: string | null;
    password: string;
    mustChangePassword: boolean;
  }
): Promise<{
  success: boolean;
  alreadyExisted?: boolean;
  userId?: string;
  email: string;
  message: string;
}> {
  const cleanMemberId = params.memberId.trim().toUpperCase();
  const cleanName = params.name.trim() || cleanMemberId;
  const cleanUnitKerja = params.unitKerja?.trim() || null;

  // Cek apakah sudah ada baris di profiles untuk member_id ini
  const { data: existingProfile } = await adminClient
    .from('profiles')
    .select('id, member_id, role')
    .ilike('member_id', cleanMemberId)
    .maybeSingle();

  if (existingProfile?.id) {
    return {
      success: true,
      alreadyExisted: true,
      userId: existingProfile.id,
      email: mapMemberIdToEmail(cleanMemberId),
      message: `Akun login untuk ${cleanMemberId} sudah terdaftar sebelumnya.`,
    };
  }

  let targetUserId: string | null = null;
  let usedEmail = mapMemberIdToEmail(cleanMemberId, 'bjsdigital.local');
  const emailCandidates = Array.from(
    new Set([
      mapMemberIdToEmail(cleanMemberId, 'bjsdigital.local'),
      mapMemberIdToEmail(cleanMemberId, 'bjsdigital.id'),
    ])
  );

  let lastErrorMsg = '';
  for (const candidateEmail of emailCandidates) {
    usedEmail = candidateEmail;
    const { data: createdData, error: createErr } = await adminClient.auth.admin.createUser({
      email: candidateEmail,
      password: params.password,
      email_confirm: true,
      user_metadata: {
        member_id: cleanMemberId,
        name: cleanName,
        role: 'anggota',
        unit_kerja: cleanUnitKerja,
      },
    });

    if (!createErr && createdData?.user?.id) {
      targetUserId = createdData.user.id;
      lastErrorMsg = '';
      break;
    }

    if (createErr) {
      const msgLower = createErr.message.toLowerCase();
      lastErrorMsg = createErr.message;

      if (msgLower.includes('already') || msgLower.includes('exists') || msgLower.includes('registered')) {
        const existingAuthUser = await findAuthUserByEmail(adminClient, candidateEmail);
        if (existingAuthUser?.id) {
          targetUserId = existingAuthUser.id;
          await adminClient.auth.admin.updateUserById(targetUserId, {
            password: params.password,
            email_confirm: true,
            user_metadata: {
              member_id: cleanMemberId,
              name: cleanName,
              role: 'anggota',
              unit_kerja: cleanUnitKerja,
            },
          });
          lastErrorMsg = '';
          break;
        }
      }

      if (msgLower.includes('invalid') || msgLower.includes('domain')) {
        continue;
      }
      break;
    }
  }

  if (!targetUserId) {
    return {
      success: false,
      email: usedEmail,
      message: lastErrorMsg
        ? `Gagal membuat akun Auth: ${lastErrorMsg}`
        : 'User Auth tidak mengembalikan ID pengguna.',
    };
  }

  const profilePayload = {
    id: targetUserId,
    role: 'anggota',
    member_id: cleanMemberId,
    name: cleanName,
    unit_kerja: cleanUnitKerja,
    managed_unit: null,
    is_active: true,
    must_change_password: params.mustChangePassword,
  };

  const { error: upsertErr } = await adminClient
    .from('profiles')
    .upsert(profilePayload, { onConflict: 'id' });

  if (upsertErr) {
    return {
      success: false,
      email: usedEmail,
      message: `Akun Auth dibuat, namun gagal menyimpan profil: ${upsertErr.message}`,
    };
  }

  return {
    success: true,
    alreadyExisted: false,
    userId: targetUserId,
    email: usedEmail,
    message: `Akun login anggota ${cleanName} (${cleanMemberId}) berhasil dibuat.`,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ success: false, message: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    if (!supabaseUrl || !supabaseServiceRoleKey) {
      return jsonResponse(
        { success: false, message: 'Konfigurasi environment Supabase Edge Function belum lengkap.' },
        500
      );
    }

    const authHeader = req.headers.get('Authorization');
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim() || '';
    if (!token) {
      return jsonResponse(
        { success: false, message: 'Token autentikasi tidak ditemukan. Silakan login ulang.' },
        401
      );
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const {
      data: { user: caller },
      error: callerError,
    } = await adminClient.auth.getUser(token);

    if (callerError || !caller) {
      return jsonResponse(
        { success: false, message: 'Sesi pengguna tidak valid atau sudah berakhir.' },
        401
      );
    }

    const { data: callerProfile, error: callerProfileErr } = await adminClient
      .from('profiles')
      .select('id, role, name, member_id, is_active')
      .eq('id', caller.id)
      .maybeSingle();

    if (callerProfileErr || !callerProfile) {
      return jsonResponse(
        { success: false, message: 'Profil pemanggil tidak ditemukan.' },
        403
      );
    }

    const normalizedRole = String(callerProfile.role || '').trim().toLowerCase();
    const isAllowedAdmin =
      callerProfile.is_active !== false &&
      (normalizedRole === 'super_admin' || normalizedRole === 'pengurus');

    if (!isAllowedAdmin) {
      return jsonResponse(
        {
          success: false,
          message: 'Akses ditolak: Hanya Super Admin aktif yang berwenang mengelola akun anggota.',
        },
        403
      );
    }

    const body = await req.json();
    const action = String(body?.action || '').trim().toLowerCase();

    if (action === 'create') {
      const memberId = String(body?.memberId || '').trim();
      const name = String(body?.name || '').trim();
      const unitKerja = body?.unitKerja ? String(body.unitKerja).trim() : null;
      const password = String(body?.password || '').trim();
      const mustChangePassword = body?.mustChangePassword !== false;

      if (!memberId) {
        return jsonResponse({ success: false, message: 'Nomor anggota wajib diisi.' }, 400);
      }
      if (password.length < 6) {
        return jsonResponse(
          { success: false, message: 'Kata sandi awal minimal harus 6 karakter.' },
          400
        );
      }

      const res = await ensureMemberAccount(adminClient, {
        memberId,
        name: name || memberId,
        unitKerja,
        password,
        mustChangePassword,
      });

      if (!res.success) {
        return jsonResponse(res, 400);
      }

      return jsonResponse(res, 200);
    }

    if (action === 'create_batch') {
      const items = Array.isArray(body?.members) ? body.members : [];
      const defaultPassword = String(body?.password || '').trim();
      const mustChangePassword = body?.mustChangePassword !== false;

      if (items.length === 0) {
        return jsonResponse({ success: false, message: 'Daftar anggota kosong.' }, 400);
      }
      if (defaultPassword.length < 6) {
        return jsonResponse(
          { success: false, message: 'Kata sandi awal minimal harus 6 karakter.' },
          400
        );
      }

      const created: { memberId: string; name: string; email: string }[] = [];
      const skipped: string[] = [];
      const failed: { memberId: string; message: string }[] = [];

      for (const item of items) {
        const mId = String(item?.memberId || '').trim();
        const mName = String(item?.name || '').trim();
        const mUnit = item?.unitKerja ? String(item.unitKerja).trim() : null;
        const itemPassword = item?.password ? String(item.password).trim() : defaultPassword;
        if (!mId) continue;

        const res = await ensureMemberAccount(adminClient, {
          memberId: mId,
          name: mName || mId,
          unitKerja: mUnit,
          password: itemPassword,
          mustChangePassword,
        });

        if (!res.success) {
          failed.push({ memberId: mId, message: res.message });
        } else if (res.alreadyExisted) {
          skipped.push(mId);
        } else {
          created.push({ memberId: mId.toUpperCase(), name: mName || mId, email: res.email });
        }
      }

      return jsonResponse({
        success: failed.length === 0 || created.length > 0,
        created,
        skipped,
        failed,
        message: `${created.length} akun baru dibuat${skipped.length > 0 ? `, ${skipped.length} sudah ada` : ''}${failed.length > 0 ? `, ${failed.length} gagal` : ''}.`,
      });
    }

    if (action === 'delete') {
      const memberId = String(body?.memberId || '').trim();
      if (!memberId) {
        return jsonResponse({ success: false, message: 'Nomor anggota wajib diisi.' }, 400);
      }

      const cleanMemberId = memberId.toUpperCase();
      if (
        callerProfile.member_id &&
        String(callerProfile.member_id).trim().toUpperCase() === cleanMemberId
      ) {
        return jsonResponse(
          {
            success: false,
            message: 'Tidak diperbolehkan menghapus akun login yang sedang Anda gunakan.',
          },
          400
        );
      }

      const emailLocal = mapMemberIdToEmail(cleanMemberId, 'bjsdigital.local');
      const emailId = mapMemberIdToEmail(cleanMemberId, 'bjsdigital.id');
      const email = emailLocal;
      const userIdsToDelete = new Set<string>();

      const { data: matchingProfiles } = await adminClient
        .from('profiles')
        .select('id, member_id')
        .ilike('member_id', cleanMemberId);

      for (const row of matchingProfiles || []) {
        if (row?.id && row.id !== caller.id) {
          userIdsToDelete.add(String(row.id));
        }
      }

      if (userIdsToDelete.size === 0) {
        for (const candidateEmail of [emailLocal, emailId]) {
          const authUser = await findAuthUserByEmail(adminClient, candidateEmail);
          if (authUser?.id && authUser.id !== caller.id) {
            userIdsToDelete.add(authUser.id);
          }
        }
      }

      // Hapus baris dari tabel profiles
      await adminClient.from('profiles').delete().ilike('member_id', cleanMemberId);

      for (const uid of userIdsToDelete) {
        await adminClient.from('profiles').delete().eq('id', uid);
        await adminClient.from('audit_logs').delete().eq('entity_id', uid);
        const { error: delAuthErr } = await adminClient.auth.admin.deleteUser(uid);
        if (delAuthErr) {
          return jsonResponse(
            {
              success: false,
              message: `Gagal menghapus akun Auth (${email}): ${delAuthErr.message}`,
            },
            400
          );
        }
      }

      return jsonResponse({
        success: true,
        deletedCount: userIdsToDelete.size,
        message:
          userIdsToDelete.size > 0
            ? `Akun login & profil ${cleanMemberId} berhasil dihapus permanen.`
            : `Tidak ditemukan akun login terpisah untuk ${cleanMemberId}.`,
      });
    }

    return jsonResponse(
      { success: false, message: `Aksi "${action}" tidak dikenali.` },
      400
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan pada server.';
    return jsonResponse({ success: false, message }, 500);
  }
});
