export const ADMIN_MANAGE_MEMBER_ACCOUNT_SQL = `CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.admin_manage_member_account(
  p_action text,
  p_member_id text DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_unit_kerja text DEFAULT NULL,
  p_password text DEFAULT NULL,
  p_must_change_password boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role text;
  v_caller_active boolean;
  v_caller_member_id text;
  v_action text := lower(trim(coalesce(p_action, '')));
  v_member_id text := upper(trim(coalesce(p_member_id, '')));
  v_name text := coalesce(nullif(trim(p_name), ''), v_member_id);
  v_unit_kerja text := nullif(trim(coalesce(p_unit_kerja, '')), '');
  v_password text := trim(coalesce(p_password, ''));
  v_email_local text;
  v_email_id text;
  v_user_id uuid;
  v_actual_email text;
  v_encrypted_pw text;
  v_deleted_count int := 0;
  v_uid uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sesi login tidak valid.');
  END IF;

  SELECT lower(coalesce(role, '')), coalesce(is_active, true), upper(coalesce(member_id, ''))
  INTO v_caller_role, v_caller_active, v_caller_member_id
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_caller_role IS NULL OR v_caller_active = false OR v_caller_role NOT IN ('super_admin', 'pengurus') THEN
    RETURN jsonb_build_object('success', false, 'message', 'Akses ditolak: hanya Super Admin aktif yang berwenang.');
  END IF;

  IF v_member_id = '' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Nomor anggota wajib diisi.');
  END IF;

  v_email_local := lower(v_member_id) || '@bjsdigital.local';
  v_email_id := lower(v_member_id) || '@bjsdigital.id';

  IF v_action = 'create' THEN
    IF length(v_password) < 6 THEN
      RETURN jsonb_build_object('success', false, 'message', 'Kata sandi awal minimal 6 karakter.');
    END IF;

    SELECT id INTO v_user_id
    FROM public.profiles
    WHERE upper(coalesce(member_id, '')) = v_member_id
    LIMIT 1;

    IF v_user_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', true,
        'alreadyExisted', true,
        'userId', v_user_id,
        'message', 'Akun login untuk ' || v_member_id || ' sudah terdaftar sebelumnya.'
      );
    END IF;

    SELECT id, email INTO v_user_id, v_actual_email
    FROM auth.users
    WHERE lower(email) IN (v_email_local, v_email_id)
    LIMIT 1;

    v_encrypted_pw := extensions.crypt(v_password, extensions.gen_salt('bf'));

    IF v_user_id IS NULL THEN
      v_user_id := gen_random_uuid();
      v_actual_email := v_email_local;

      INSERT INTO auth.users (
        instance_id,
        id,
        aud,
        role,
        email,
        encrypted_password,
        email_confirmed_at,
        raw_app_meta_data,
        raw_user_meta_data,
        created_at,
        updated_at,
        confirmation_token,
        recovery_token,
        email_change_token_new,
        email_change
      ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_user_id,
        'authenticated',
        'authenticated',
        v_actual_email,
        v_encrypted_pw,
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('member_id', v_member_id, 'name', v_name, 'role', 'anggota', 'unit_kerja', v_unit_kerja),
        now(),
        now(),
        '',
        '',
        '',
        ''
      );

      INSERT INTO auth.identities (
        id,
        user_id,
        identity_data,
        provider,
        provider_id,
        last_sign_in_at,
        created_at,
        updated_at
      ) VALUES (
        gen_random_uuid(),
        v_user_id,
        jsonb_build_object('sub', v_user_id::text, 'email', v_actual_email, 'email_verified', true, 'phone_verified', false),
        'email',
        v_user_id::text,
        now(),
        now(),
        now()
      ) ON CONFLICT DO NOTHING;
    ELSE
      UPDATE auth.users
      SET
        encrypted_password = v_encrypted_pw,
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) ||
          jsonb_build_object('member_id', v_member_id, 'name', v_name, 'role', 'anggota', 'unit_kerja', v_unit_kerja),
        updated_at = now()
      WHERE id = v_user_id;

      IF NOT EXISTS (
        SELECT 1 FROM auth.identities WHERE user_id = v_user_id AND provider = 'email'
      ) THEN
        INSERT INTO auth.identities (
          id,
          user_id,
          identity_data,
          provider,
          provider_id,
          last_sign_in_at,
          created_at,
          updated_at
        ) VALUES (
          gen_random_uuid(),
          v_user_id,
          jsonb_build_object('sub', v_user_id::text, 'email', coalesce(v_actual_email, v_email_local), 'email_verified', true, 'phone_verified', false),
          'email',
          v_user_id::text,
          now(),
          now(),
          now()
        ) ON CONFLICT DO NOTHING;
      END IF;
    END IF;

    INSERT INTO public.profiles (
      id,
      role,
      member_id,
      name,
      unit_kerja,
      managed_unit,
      is_active,
      must_change_password
    ) VALUES (
      v_user_id,
      'anggota',
      v_member_id,
      v_name,
      v_unit_kerja,
      NULL,
      true,
      coalesce(p_must_change_password, true)
    )
    ON CONFLICT (id) DO UPDATE SET
      role = EXCLUDED.role,
      member_id = EXCLUDED.member_id,
      name = EXCLUDED.name,
      unit_kerja = EXCLUDED.unit_kerja,
      is_active = true,
      must_change_password = EXCLUDED.must_change_password;

    RETURN jsonb_build_object(
      'success', true,
      'userId', v_user_id,
      'message', 'Akun login anggota ' || v_name || ' (' || v_member_id || ') berhasil dibuat.'
    );

  ELSIF v_action = 'delete' THEN
    IF v_caller_member_id = v_member_id THEN
      RETURN jsonb_build_object('success', false, 'message', 'Tidak diperbolehkan menghapus akun yang sedang Anda gunakan.');
    END IF;

    FOR v_uid IN
      SELECT DISTINCT uid FROM (
        SELECT id AS uid FROM public.profiles WHERE upper(coalesce(member_id, '')) = v_member_id
        UNION
        SELECT id AS uid FROM auth.users WHERE lower(email) IN (v_email_local, v_email_id)
      ) t
      WHERE uid IS NOT NULL AND uid <> auth.uid()
    LOOP
      DELETE FROM public.audit_logs WHERE entity_id = v_uid::text;
      DELETE FROM public.profiles WHERE id = v_uid;
      DELETE FROM auth.users WHERE id = v_uid;
      v_deleted_count := v_deleted_count + 1;
    END LOOP;

    DELETE FROM public.profiles WHERE upper(coalesce(member_id, '')) = v_member_id AND id <> auth.uid();

    RETURN jsonb_build_object(
      'success', true,
      'deletedCount', v_deleted_count,
      'message', 'Akun login & profil ' || v_member_id || ' berhasil dihapus permanen.'
    );
  ELSE
    RETURN jsonb_build_object('success', false, 'message', 'Aksi tidak dikenali.');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_member_account(text, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_manage_member_account(text, text, text, text, text, boolean) TO authenticated;
`;
