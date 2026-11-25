import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FileSpreadsheet,
  Download,
  Upload,
  RefreshCw,
  PlusCircle,
  X,
  AlertCircle,
  Scale,
  Trash2,
  Calendar,
  Check,
} from 'lucide-react';
import {
  Member,
  SavingsTransaction,
  Loan,
  LoanRepayment,
  CashFlowRecord,
  BusinessUnitTransaction,
  SimpanPinjamCashMutation,
  CooperativeSummary,
  UserRole,
  AuthUser,
  OpeningReconciliationData,
} from '../types';
import { formatRupiah, formatDateIndo } from '../utils/formatters';
import { isAnggotaUser, isSuperAdmin } from '../utils/permissions';
import { RekonsiliasiModal } from './RekonsiliasiModal';
import { ComparativeReportSection } from './ComparativeReportSection';
import { fetchLatestOpeningReconciliation } from '../services/reconciliationService';
import {
  deleteCashFlowRecord,
  updateCashFlowDate,
  isMemberExitCashFlow,
  reclassifyAll2026MemberExitsTo2025,
} from '../services/cashFlowService';
import { getKasIndukBreakdownForYear } from '../services/reportService';

const MIGRATION_FLAG_EXIT_2025 = 'bjs_migrated_2026_exits_all_2025_v2';

interface LaporanViewProps {
  summary: CooperativeSummary;
  members: Member[];
  savings: SavingsTransaction[];
  loans: Loan[];
  repayments: LoanRepayment[];
  cashFlow: CashFlowRecord[];
  businessTransactions?: BusinessUnitTransaction[];
  spCashMutations?: SimpanPinjamCashMutation[];
  onAddCashFlow: (record: Omit<CashFlowRecord, 'id'>) => Promise<any> | void;
  onResetData: () => void;
  onImportData: (importedData: any) => void;
  isLoading?: boolean;
  error?: string | null;
  isFromSupabase?: boolean;
  onRefresh?: () => void;
  userRole?: UserRole;
  currentUser?: AuthUser | null;
}

export const LaporanView: React.FC<LaporanViewProps> = ({
  summary,
  members,
  savings,
  loans,
  repayments,
  cashFlow,
  businessTransactions = [],
  spCashMutations = [],
  onAddCashFlow,
  onResetData,
  onImportData,
  isLoading = false,
  error = null,
  isFromSupabase = false,
  onRefresh,
  userRole = 'pengurus',
  currentUser,
}) => {
  const effectiveUser = currentUser || { id: '', username: '', name: '', role: userRole };
  const isAnggota = isAnggotaUser(effectiveUser);
  const canEditComparative = isSuperAdmin(effectiveUser);
  const currentYearTarget = Math.max(2026, new Date().getFullYear());
  const [activeSubTab, setActiveSubTab] = useState<'keuangan' | 'arus_kas'>('keuangan');
  const [filterType, setFilterType] = useState<'semua' | 'masuk' | 'keluar'>('semua');
  const [filterAccount, setFilterAccount] = useState<'semua' | 'kas_induk' | 'kas_sp'>('semua');
  const [filterYear, setFilterYear] = useState<string>(String(currentYearTarget));
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);
  const [editingDateId, setEditingDateId] = useState<string | null>(null);
  const [editingDateValue, setEditingDateValue] = useState<string>('2025-12-31');
  const [isSavingDateId, setIsSavingDateId] = useState<string | null>(null);
  const [isReclassifyingExits, setIsReclassifyingExits] = useState<boolean>(false);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const [kasFeedback, setKasFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [expenseFormError, setExpenseFormError] = useState<string | null>(null);
  const [isAddExpenseModalOpen, setIsAddExpenseModalOpen] = useState(false);
  const [isReconModalOpen, setIsReconModalOpen] = useState(false);
  const [reconciliationData, setReconciliationData] = useState<OpeningReconciliationData | null>(null);
  const autoExitMigrationAttempted = useRef(false);

  const pending2026MemberExits = useMemo(
    () =>
      cashFlow.filter((cf) => {
        const d = String(cf.date || '').slice(0, 10);
        return isMemberExitCashFlow(cf) && d.startsWith('2026-');
      }),
    [cashFlow]
  );

  const availableCashYears = useMemo(() => {
    const years = new Set<string>([String(currentYearTarget)]);
    for (const cf of cashFlow) {
      const m = String(cf.date || '').match(/^(\d{4})/);
      if (m) years.add(m[1]);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [cashFlow, currentYearTarget]);

  const kasIndukSyncYear = useMemo(() => {
    if (filterYear !== 'semua') {
      const parsed = Number(filterYear);
      if (!isNaN(parsed) && parsed >= 2026) return parsed;
    }
    return currentYearTarget;
  }, [filterYear, currentYearTarget]);

  const kasIndukSync = useMemo(
    () => getKasIndukBreakdownForYear(kasIndukSyncYear, cashFlow, repayments),
    [kasIndukSyncYear, cashFlow, repayments]
  );

  useEffect(() => {
    if (!isAnggota) {
      fetchLatestOpeningReconciliation().then((res) => {
        if (res.reconciliation) {
          setReconciliationData(res.reconciliation);
        }
      });
    }
  }, [isAnggota]);

  // Pindahkan otomatis mutasi anggota keluar yang sempat tercatat di 2026 (s/d 2026-11-23) ke 2025-12-31
  useEffect(() => {
    if (!canEditComparative || !isFromSupabase || autoExitMigrationAttempted.current) return;
    if (typeof window !== 'undefined' && localStorage.getItem(MIGRATION_FLAG_EXIT_2025) === 'true') {
      return;
    }
    if (pending2026MemberExits.length === 0) return;

    autoExitMigrationAttempted.current = true;
    reclassifyAll2026MemberExitsTo2025({
      cashFlow,
      savings,
      members,
      currentUser,
      targetDate: '2025-12-31',
      maxDateCutoff: '2026-11-23',
    }).then(async (res) => {
      if (res.success) {
        try {
          localStorage.setItem(MIGRATION_FLAG_EXIT_2025, 'true');
        } catch {}
        if (res.updatedCashFlowCount + res.updatedSavingsCount + res.updatedMembersCount > 0) {
          setKasFeedback({ type: 'success', message: res.message });
          await Promise.resolve(onRefresh?.());
        }
      }
    });
  }, [canEditComparative, isFromSupabase, pending2026MemberExits.length, cashFlow, savings, members, currentUser, onRefresh]);

  const handleReconSuccess = (rec: OpeningReconciliationData) => {
    setReconciliationData(rec);
    if (onRefresh) {
      onRefresh();
    }
  };

  const [expenseForm, setExpenseForm] = useState({
    type: 'keluar' as 'masuk' | 'keluar',
    category: 'operasional' as CashFlowRecord['category'],
    targetAccount: 'kas_koperasi' as 'kas_koperasi' | 'kas_bank',
    amount: 150000,
    date: new Date().toISOString().split('T')[0],
    description: 'Biaya perlengkapan operasional & ATK Koperasi',
  });
  const [isSubmittingExpense, setIsSubmittingExpense] = useState(false);

  // TAMPILAN KHUSUS ANGGOTA (DATA PRIBADI SAJA, TANPA MEMBOCORKAN KEUANGAN INTERNAL ORGANISASI)
  if (isAnggota) {
    const myMemberId = (currentUser?.memberId || currentUser?.username || 'BJS-001').trim();
    const myMember = members.find((m) => m.id.toLowerCase() === myMemberId.toLowerCase()) || {
      id: myMemberId,
      name: currentUser?.name || 'Anggota Koperasi',
      nik: '-',
      phone: '-',
      job: currentUser?.unitKerja || 'Dinas',
      address: 'Kabupaten Cirebon',
      status: 'aktif',
      joinDate: '2023-01-01',
    };
    const mySavings = savings.filter((s) => s.memberId?.toLowerCase() === myMemberId.toLowerCase());
    let myPokok = 0;
    let myWajib = 0;
    let myBerjangka = 0;
    mySavings.forEach((s) => {
      const amt = Number(s.amount) || 0;
      const sign = s.txType === 'tarik' ? -1 : 1;
      if (s.type === 'pokok') myPokok += sign * amt;
      else if (s.type === 'wajib') myWajib += sign * amt;
      else if (s.type === 'berjangka' && s.statusBerjangka !== 'dibatalkan' && s.statusBerjangka !== 'selesai') {
        myBerjangka += sign * amt;
      }
    });
    const myTotalSavings = myPokok + myWajib + myBerjangka;

    return (
      <div className="space-y-6">
        {/* Notifikasi Status Data & Loading */}
        {error && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-3 shadow-2xs">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="font-medium">{error}</span>
            </div>
            {onRefresh && (
              <button
                onClick={onRefresh}
                className="px-3 py-1 text-[11px] font-bold bg-amber-200 hover:bg-amber-300 rounded-lg text-amber-950 transition cursor-pointer"
              >
                Muat Ulang
              </button>
            )}
          </div>
        )}

        {isLoading && (
          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 text-xs flex items-center gap-2.5 shadow-2xs animate-pulse">
            <div className="w-4 h-4 border-2 border-blue-800 border-t-transparent rounded-full animate-spin shrink-0" />
            <span className="font-semibold">Mengambil data laporan dari tabel Supabase PostgreSQL...</span>
          </div>
        )}

        {/* Member Personalized Banner */}
        <div className="bg-gradient-to-r from-blue-950 via-blue-900 to-red-950 rounded-2xl p-6 text-white shadow-md border border-blue-800/40">
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-600 text-white shadow-xs">
              LAPORAN KEUANGAN PRIBADI ANGGOTA
            </span>
            {isFromSupabase ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                Supabase PostgreSQL
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/40">
                Cadangan Lokal
              </span>
            )}
          </div>
          <h2 className="text-xl font-black text-white">Ringkasan Finansial: {myMember.name}</h2>
          <p className="text-xs text-blue-200 mt-1 font-mono">
            No. Registrasi: {myMember.id} &bull; Status: {String(myMember.status).toUpperCase()}
          </p>
        </div>

        {/* Personal 3 KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs font-bold uppercase text-slate-500">Total Simpanan Saya</span>
            <div className="text-2xl font-black font-mono text-slate-900 mt-2">{formatRupiah(myTotalSavings)}</div>
            <div className="text-[11px] text-slate-500 mt-1">{mySavings.length} transaksi tercatat</div>
          </div>
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs font-bold uppercase text-slate-500">Simpanan Pokok & Wajib</span>
            <div className="text-2xl font-black font-mono text-blue-950 mt-2">{formatRupiah(myPokok + myWajib)}</div>
            <div className="text-[11px] text-slate-500 mt-1">
              Pokok: {formatRupiah(myPokok)} | Wajib: {formatRupiah(myWajib)}
            </div>
          </div>
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs font-bold uppercase text-slate-500">Simpanan Berjangka 6%</span>
            <div className="text-2xl font-black font-mono text-red-950 mt-2">{formatRupiah(myBerjangka)}</div>
            <div className="text-[11px] text-slate-500 mt-1">Bilyet resmi berjangka</div>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
          <p className="font-semibold">Catatan Transparansi Koperasi:</p>
          <p className="mt-1 text-slate-600">
            Sesuai ketentuan AD/ART Koperasi Brama Jaya Sejahtera, Laporan Neraca SAK ETAP dan Pembukuan Kas Mutasi Keuangan Organisasi secara menyeluruh dikelola oleh Pengurus dan Pengawas Koperasi.
          </p>
        </div>
      </div>
    );
  }

  const filteredCashFlow = cashFlow.filter((cf) => {
    if (filterType !== 'semua' && cf.type !== filterType) return false;
    const isSpAccount = cf.category === 'biaya_admin' || cf.targetAccount === 'kas_operasional_sp';
    if (filterAccount === 'kas_induk' && isSpAccount) return false;
    if (filterAccount === 'kas_sp' && !isSpAccount) return false;
    if (filterYear !== 'semua') {
      const y = String(cf.date || '').slice(0, 4);
      if (y !== filterYear) return false;
    }
    return true;
  });

  const totalMasuk = filteredCashFlow
    .filter((cf) => cf.type === 'masuk')
    .reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
  const totalKeluar = filteredCashFlow
    .filter((cf) => cf.type === 'keluar')
    .reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);

  const handleDeleteCashFlowItem = async (id: string) => {
    if (isDeletingId) return;
    setIsDeletingId(id);
    setKasFeedback(null);
    try {
      const res = await deleteCashFlowRecord(id, currentUser);
      if (!res.success) {
        setKasFeedback({ type: 'error', message: res.message });
        return;
      }
      setConfirmDeleteId(null);
      setKasFeedback({ type: 'success', message: res.message });
      await Promise.resolve(onRefresh?.());
    } finally {
      setIsDeletingId(null);
    }
  };

  const handleSaveCashFlowDate = async (id: string) => {
    if (isSavingDateId || !editingDateValue) return;
    setIsSavingDateId(id);
    setKasFeedback(null);
    try {
      const res = await updateCashFlowDate(id, editingDateValue, currentUser);
      if (!res.success) {
        setKasFeedback({ type: 'error', message: res.message });
        return;
      }
      setEditingDateId(null);
      setKasFeedback({ type: 'success', message: res.message });
      await Promise.resolve(onRefresh?.());
    } finally {
      setIsSavingDateId(null);
    }
  };

  const handleMove2026ExitsTo2025 = async () => {
    if (isReclassifyingExits || pending2026MemberExits.length === 0) return;
    setIsReclassifyingExits(true);
    setKasFeedback(null);
    try {
      const res = await reclassifyAll2026MemberExitsTo2025({
        cashFlow,
        savings,
        members,
        currentUser,
        targetDate: '2025-12-31',
        maxDateCutoff: '2026-12-31',
      });
      if (!res.success) {
        setKasFeedback({ type: 'error', message: res.message });
        return;
      }
      try {
        localStorage.setItem(MIGRATION_FLAG_EXIT_2025, 'true');
      } catch {}
      setKasFeedback({ type: 'success', message: res.message });
      await Promise.resolve(onRefresh?.());
    } finally {
      setIsReclassifyingExits(false);
    }
  };

  const handleExportBackup = () => {
    const backupData = {
      version: '1.0',
      exportDate: new Date().toISOString(),
      members,
      savings,
      loans,
      repayments,
      cashFlow,
    };

    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(backupData, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `KSP_BramaJayaSejahtera_Backup_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (parsed.members && parsed.savings && parsed.loans) {
          onImportData(parsed);
          setKasFeedback({
            type: 'success',
            message: 'Berkas cadangan terbaca. Seluruh data koperasi disinkronkan melalui server database.',
          });
        } else {
          setKasFeedback({ type: 'error', message: 'Format berkas cadangan JSON tidak sesuai.' });
        }
      } catch {
        setKasFeedback({ type: 'error', message: 'Gagal membaca berkas JSON cadangan.' });
      }
    };
    reader.readAsText(file);
  };

  const handleAddExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingExpense) return;
    setExpenseFormError(null);

    if (expenseForm.amount <= 0 || !expenseForm.description.trim()) {
      setExpenseFormError('Silakan masukkan nominal yang valid (> 0) dan isi uraian transaksi.');
      return;
    }

    setIsSubmittingExpense(true);
    try {
      const res = await onAddCashFlow({
        date: expenseForm.date,
        type: expenseForm.type,
        category: expenseForm.category,
        targetAccount: expenseForm.targetAccount,
        amount: expenseForm.amount,
        referenceId: `${expenseForm.type === 'masuk' ? 'BM' : 'BK'}-${Date.now().toString().slice(-4)}`,
        description: expenseForm.description.trim(),
      });

      if (res && typeof res === 'object' && res.success === false) {
        setExpenseFormError(res.message || 'Gagal mencatat mutasi kas.');
        return;
      }

      setIsAddExpenseModalOpen(false);
      setExpenseFormError(null);
      setKasFeedback({
        type: 'success',
        message: 'Mutasi kas operasional berhasil disimpan dan tersinkron ke Laporan Keuangan.',
      });
      setExpenseForm({
        type: 'keluar',
        category: 'operasional',
        targetAccount: 'kas_koperasi',
        amount: 100000,
        date: new Date().toISOString().split('T')[0],
        description: '',
      });
    } finally {
      setIsSubmittingExpense(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Official Print Header for Physical Printouts */}
      <div className="hidden print:flex items-center justify-between pb-4 mb-4 border-b-2 border-slate-800">
        <div className="flex items-center gap-3">
          <img
            src="/logo-bjs.png"
            alt="Logo BJS"
            className="w-14 h-14 object-contain"
            referrerPolicy="no-referrer"
          />
          <div>
            <h1 className="text-lg font-black tracking-tight text-slate-900 uppercase">
              KOPERASI BRAMA JAYA SEJAHTERA
            </h1>
            <p className="text-[11px] text-blue-900 font-bold tracking-wide">
              BJS DIGITAL • BERSAMA MAJU SEJAHTERA
            </p>
            <p className="text-[10px] text-slate-500">
              Badan Hukum No: AHU-0018942.AH.01.26.TAHUN 2023 | SAK ETAP
            </p>
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-600">
          <p className="font-bold text-xs text-slate-900">LAPORAN KEUANGAN & PEMBUKUAN</p>
          <p>Tanggal Cetak: {formatDateIndo(new Date().toISOString())}</p>
          <p className="text-[10px] text-slate-400">Dokumen Sah & Resmi Koperasi</p>
        </div>
      </div>

      {/* Notifikasi Status Data & Loading */}
      {error && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="font-medium">{error}</span>
          </div>
          {onRefresh && (
            <button
              onClick={onRefresh}
              className="px-3 py-1 text-[11px] font-bold bg-amber-200 hover:bg-amber-300 rounded-lg text-amber-950 transition cursor-pointer"
            >
              Muat Ulang
            </button>
          )}
        </div>
      )}

      {isLoading && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs flex items-center gap-2.5 shadow-2xs animate-pulse">
          <div className="w-4 h-4 border-2 border-emerald-700 border-t-transparent rounded-full animate-spin shrink-0" />
          <span className="font-semibold">Mengambil data buku kas dari tabel Supabase PostgreSQL...</span>
        </div>
      )}

      {/* Top Header Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200">
        <div className="flex flex-wrap items-center gap-4">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
            <span>Laporan Keuangan Koperasi</span>
          </h2>

          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveSubTab('keuangan')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSubTab === 'keuangan'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Neraca & Laba Rugi
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('arus_kas')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSubTab === 'arus_kas'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Buku Mutasi Kas ({cashFlow.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isAnggota && (
            <button
              type="button"
              onClick={() => setIsReconModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-950 hover:bg-blue-900 text-white font-semibold text-xs transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Scale className="w-3.5 h-3.5 text-blue-300" />
              <span>Rekonsiliasi Saldo Awal</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Backup JSON</span>
          </button>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition cursor-pointer whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>Pulihkan Data</span>
            <input type="file" accept=".json" onChange={handleImportFile} className="hidden" />
          </label>
          {confirmReset ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs">
              <span className="text-amber-900 font-medium">Muat ulang data?</span>
              <button
                type="button"
                onClick={() => {
                  setConfirmReset(false);
                  onResetData();
                }}
                className="px-2 py-0.5 rounded bg-amber-800 hover:bg-amber-900 text-white font-semibold cursor-pointer"
              >
                Ya
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 font-semibold cursor-pointer"
              >
                Batal
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              title="Muat Ulang Data dari Server"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {reconciliationData && activeSubTab === 'keuangan' && (
        <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <span>
            Rekonsiliasi Saldo Awal: <strong>{reconciliationData.status.toUpperCase()}</strong> &middot; No. BA:{' '}
            <strong>{reconciliationData.baNumber || '-'}</strong>
          </span>
          <span className="font-mono tabular-nums">
            Terverifikasi: <strong>{formatRupiah(reconciliationData.totalVerified)}</strong> (Bank:{' '}
            {formatRupiah(reconciliationData.verifiedBank)}, Kas: {formatRupiah(reconciliationData.verifiedCash)})
          </span>
        </div>
      )}

      {activeSubTab === 'keuangan' ? (
        <ComparativeReportSection
          summary={summary}
          savings={savings}
          loans={loans}
          repayments={repayments}
          cashFlow={cashFlow}
          businessTransactions={businessTransactions}
          spCashMutations={spCashMutations}
          canEdit={canEditComparative}
          onOpenBukuKas={() => {
            setActiveSubTab('arus_kas');
            setFilterAccount('kas_induk');
          }}
        />
      ) : (
      /* BUKU ARUS KAS MUTASI */
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Buku Mutasi Kas (Cash Flow)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pencatatan uang masuk dan keluar operasional koperasi
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter Akun Kas"
              value={filterAccount}
              onChange={(e) => setFilterAccount(e.target.value as 'semua' | 'kas_induk' | 'kas_sp')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="semua">Semua Akun</option>
              <option value="kas_induk">Kas Induk (Fisik &amp; Bank)</option>
              <option value="kas_sp">Kas Unit SP / Admin</option>
            </select>

            <select
              aria-label="Filter Tahun Mutasi Kas"
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="semua">Semua Tahun</option>
              {availableCashYears.map((y) => (
                <option key={y} value={y}>
                  Tahun {y}
                </option>
              ))}
            </select>

            <div className="flex bg-slate-100 p-1 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => setFilterType('semua')}
                className={`px-3 py-1 rounded-md transition cursor-pointer ${
                  filterType === 'semua' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Semua
              </button>
              <button
                type="button"
                onClick={() => setFilterType('masuk')}
                className={`px-3 py-1 rounded-md transition cursor-pointer ${
                  filterType === 'masuk' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Kas Masuk
              </button>
              <button
                type="button"
                onClick={() => setFilterType('keluar')}
                className={`px-3 py-1 rounded-md transition cursor-pointer ${
                  filterType === 'keluar' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Kas Keluar
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setExpenseFormError(null);
                setIsAddExpenseModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs transition cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Catat Beban / Operasional</span>
            </button>
          </div>
        </div>

        {/* Ringkasan Saldo Kas Induk & Total Filter */}
        <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="bg-white px-3.5 py-2.5 rounded-lg border border-slate-200">
            <div className="text-[11px] text-slate-500">Kas Masuk (Sesuai Filter)</div>
            <div className="font-mono tabular-nums font-bold text-emerald-700 text-sm mt-0.5">
              +{formatRupiah(totalMasuk)}
            </div>
          </div>
          <div className="bg-white px-3.5 py-2.5 rounded-lg border border-slate-200">
            <div className="text-[11px] text-slate-500">Kas Keluar (Sesuai Filter)</div>
            <div className="font-mono tabular-nums font-bold text-rose-700 text-sm mt-0.5">
              -{formatRupiah(totalKeluar)}
            </div>
          </div>
          <div className="bg-white px-3.5 py-2.5 rounded-lg border border-slate-200">
            {filterYear === '2025' ? (
              <>
                <div className="text-[11px] text-slate-500">
                  Saldo Kas Induk 2025 (Neraca RAT 2025)
                </div>
                <div className="font-mono tabular-nums font-bold text-slate-900 text-sm mt-0.5">
                  {formatRupiah(88295000)}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Mutasi buku kas 2025 di bawah adalah catatan historis sebelum cut-off 2026
                </div>
              </>
            ) : (
              <>
                <div className="text-[11px] text-slate-500">
                  Saldo Kas Induk {kasIndukSyncYear} (Sinkron Neraca)
                </div>
                <div className="font-mono tabular-nums font-bold text-slate-900 text-sm mt-0.5">
                  {formatRupiah(kasIndukSync.total)}
                </div>
                {kasIndukSync.unloggedRepaymentsNet > 0 && (
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Termasuk angsuran belum masuk buku kas: {formatRupiah(kasIndukSync.unloggedRepaymentsNet)}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {canEditComparative && pending2026MemberExits.length > 0 && (
          <div className="mx-5 mt-4 px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <span>
              Terdapat <strong>{pending2026MemberExits.length}</strong> mutasi pengembalian simpanan anggota keluar yang masih bertanggal <strong>2026</strong>.
            </span>
            <button
              type="button"
              disabled={isReclassifyingExits}
              onClick={handleMove2026ExitsTo2025}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-800 hover:bg-amber-900 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>{isReclassifyingExits ? 'Memindahkan...' : 'Pindahkan ke 31 Des 2025'}</span>
            </button>
          </div>
        )}

        {kasFeedback && (
          <div
            className={`mx-5 mt-4 px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
              kasFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <span>{kasFeedback.message}</span>
            <button
              type="button"
              onClick={() => setKasFeedback(null)}
              className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3.5">Tanggal &amp; Ref</th>
                <th className="px-5 py-3.5">Uraian / Deskripsi</th>
                <th className="px-5 py-3.5">Kategori</th>
                <th className="px-5 py-3.5 text-right">Kas Masuk (+)</th>
                <th className="px-5 py-3.5 text-right">Kas Keluar (-)</th>
                {canEditComparative && <th className="px-4 py-3.5 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredCashFlow.length === 0 ? (
                <tr>
                  <td colSpan={canEditComparative ? 6 : 5} className="text-center py-8 text-slate-400">
                    Tidak ada data mutasi kas sesuai filter.
                  </td>
                </tr>
              ) : (
                filteredCashFlow.map((item) => {
                  const isSpRow = item.category === 'biaya_admin' || item.targetAccount === 'kas_operasional_sp';
                  return (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {editingDateId === item.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="date"
                              value={editingDateValue}
                              onChange={(e) => setEditingDateValue(e.target.value)}
                              className="px-2 py-1 text-xs rounded border border-blue-400 bg-white text-slate-900 focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={isSavingDateId === item.id}
                              onClick={() => handleSaveCashFlowDate(item.id)}
                              title="Simpan tanggal"
                              className="p-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isSavingDateId === item.id}
                              onClick={() => setEditingDateId(null)}
                              title="Batal"
                              className="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="font-medium text-slate-800">{formatDateIndo(item.date)}</div>
                            <div className="font-mono text-[10px] text-slate-400 mt-0.5">{item.referenceId}</div>
                          </>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 font-medium max-w-sm">
                        <div>{item.description}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {isSpRow
                            ? 'Kas Unit SP (di luar Kas Induk)'
                            : item.targetAccount === 'kas_bank'
                            ? 'Kas Bank (Kas Induk)'
                            : 'Kas Fisik (Kas Induk)'}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {item.category === 'saldo_awal' ? (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              item.type === 'keluar'
                                ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                : 'bg-blue-100 text-blue-900 border border-blue-200'
                            }`}
                          >
                            {item.type === 'keluar' ? 'Reversal Saldo Awal' : 'Saldo Awal Terverifikasi'}
                          </span>
                        ) : (
                          <span className="capitalize px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">
                            {item.category.replace(/_/g, ' ')}
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-bold text-emerald-700 whitespace-nowrap">
                        {item.type === 'masuk' ? formatRupiah(item.amount) : '-'}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-bold text-rose-700 whitespace-nowrap">
                        {item.type === 'keluar' ? formatRupiah(item.amount) : '-'}
                      </td>
                      {canEditComparative && (
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          {item.category === 'saldo_awal' ? (
                            <span className="text-[10px] text-slate-400">Terkunci</span>
                          ) : confirmDeleteId === item.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isDeletingId === item.id}
                                onClick={() => handleDeleteCashFlowItem(item.id)}
                                className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {isDeletingId === item.id ? '...' : 'Ya'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeletingId === item.id}
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  setEditingDateId(item.id);
                                  setEditingDateValue(String(item.date || '').slice(0, 10) || '2025-12-31');
                                }}
                                title="Ubah tanggal / tahun transaksi"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-blue-700 hover:bg-blue-50 transition cursor-pointer"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDateId(null);
                                  setConfirmDeleteId(item.id);
                                }}
                                title="Hapus mutasi kas ini"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-mono tabular-nums text-xs font-bold">
              <tr>
                <td colSpan={3} className="px-5 py-3 text-right font-sans">
                  Total Mutasi ({filteredCashFlow.length} baris):
                </td>
                <td className="px-5 py-3 text-right text-emerald-700">
                  +{formatRupiah(totalMasuk)}
                </td>
                <td className="px-5 py-3 text-right text-rose-700">
                  -{formatRupiah(totalKeluar)}
                </td>
                {canEditComparative && (
                  <td className="px-4 py-3 text-right text-slate-700">
                    Net: {formatRupiah(totalMasuk - totalKeluar)}
                  </td>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      )}

      {/* MODAL: CATAT BIAYA OPERASIONAL / TRANSAKSI KAS */}
      {isAddExpenseModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-y-auto">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl transition-all border border-slate-200 overflow-hidden my-6">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
              <h3 className="text-base font-bold text-slate-900">Catat Mutasi Kas Operasional</h3>
              <button
                onClick={() => setIsAddExpenseModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddExpenseSubmit} className="p-6 space-y-4 text-xs">
              {expenseFormError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {expenseFormError}
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Arah Arus Kas</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setExpenseForm({ ...expenseForm, type: 'keluar', category: 'operasional' })}
                    className={`py-2 rounded-lg font-semibold border transition cursor-pointer text-center ${
                      expenseForm.type === 'keluar'
                        ? 'bg-rose-50 border-rose-500 text-rose-800'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    Pengeluaran / Beban (-)
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpenseForm({ ...expenseForm, type: 'masuk', category: 'operasional' })}
                    className={`py-2 rounded-lg font-semibold border transition cursor-pointer text-center ${
                      expenseForm.type === 'masuk'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    Pemasukan Kas (+)
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Akun Kas (Pemisahan Kas Fisik vs Bank)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setExpenseForm({ ...expenseForm, targetAccount: 'kas_koperasi' })}
                    className={`py-2 px-3 rounded-lg font-semibold border transition cursor-pointer text-center flex items-center justify-center gap-1.5 ${
                      expenseForm.targetAccount === 'kas_koperasi'
                        ? 'bg-blue-50 border-blue-500 text-blue-900 shadow-2xs'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <span>💵</span>
                    <span>Kas Tunai Fisik</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpenseForm({ ...expenseForm, targetAccount: 'kas_bank' })}
                    className={`py-2 px-3 rounded-lg font-semibold border transition cursor-pointer text-center flex items-center justify-center gap-1.5 ${
                      expenseForm.targetAccount === 'kas_bank'
                        ? 'bg-purple-50 border-purple-500 text-purple-900 shadow-2xs'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <span>🏦</span>
                    <span>Kas di Bank</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 mt-1">
                  {expenseForm.targetAccount === 'kas_bank'
                    ? 'Mutasi akan mempengaruhi saldo Kas di Bank (Rekening BJS)'
                    : 'Mutasi akan mempengaruhi saldo Kas Tunai Fisik (Brankas Koperasi)'}
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kategori Transaksi</label>
                <select
                  value={expenseForm.category}
                  onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:outline-none bg-white font-medium"
                >
                  {expenseForm.type === 'keluar' ? (
                    <>
                      <option value="operasional">Beban Operasional & ATK Koperasi</option>
                      <option value="operasional_sp">Beban Operasional Unit Simpan Pinjam</option>
                    </>
                  ) : (
                    <>
                      <option value="operasional">Pendapatan Operasional Lainnya</option>
                      <option value="unit_usaha">Setoran Pendapatan Unit Usaha</option>
                    </>
                  )}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nominal (Rp)</label>
                <input
                  type="number"
                  min={1}
                  step={1000}
                  required
                  value={expenseForm.amount || ''}
                  onChange={(e) => setExpenseForm({ ...expenseForm, amount: Math.max(0, Number(e.target.value)) })}
                  className="w-full px-3 py-2 font-mono font-bold rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tanggal Transaksi</label>
                <input
                  type="date"
                  required
                  value={expenseForm.date}
                  onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Uraian / Keterangan</label>
                <textarea
                  rows={2}
                  required
                  placeholder="Contoh: Pembelian buku kwitansi, tinta stempel, konsumsi rapat..."
                  value={expenseForm.description}
                  onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:outline-none"
                ></textarea>
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isSubmittingExpense}
                  onClick={() => setIsAddExpenseModalOpen(false)}
                  className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingExpense || expenseForm.amount <= 0 || !expenseForm.description.trim()}
                  className="px-5 py-2 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {isSubmittingExpense ? (
                    <>
                      <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin inline-block"></span>
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <span>Simpan Mutasi Kas</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL REKONSILIASI SALDO AWAL */}
      {!isAnggota && (
        <RekonsiliasiModal
          isOpen={isReconModalOpen}
          onClose={() => setIsReconModalOpen(false)}
          historicalSavings={summary.totalSavings.total}
          savingsCount={savings.length}
          currentReconciliation={reconciliationData}
          onSuccess={handleReconSuccess}
          currentUser={currentUser}
        />
      )}
    </div>
  );
};
