import { useState } from 'react';
import { FileSpreadsheet, FolderSearch, Loader2, X } from 'lucide-react';
import type { PartyState } from '@shared/types';
import { useI18n } from '@/i18n';
import { apiClient } from '@/services/apiClient';
import type { DriveSpreadsheetFile, HostAuthSession } from '@/services/googleDrive';

interface ImportPartyModalProps {
  hostSession: HostAuthSession;
  activeSpreadsheetIds: string[];
  onImported: (result: { partyCode: string; state: PartyState; codeChanged: boolean }) => void;
  onClose: () => void;
}

export function ImportPartyModal({
  hostSession,
  activeSpreadsheetIds,
  onImported,
  onClose,
}: ImportPartyModalProps) {
  const { t } = useI18n();
  const [driveFiles, setDriveFiles] = useState<DriveSpreadsheetFile[] | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | undefined>(undefined);
  const [loadingDrive, setLoadingDrive] = useState(false);

  const [manualInput, setManualInput] = useState('');
  const [passcode, setPasscode] = useState('');
  const [importingTarget, setImportingTarget] = useState<string | null>(null);
  const [error, setError] = useState('');

  const activeSet = new Set(activeSpreadsheetIds);
  const isBusy = Boolean(importingTarget);

  const handleLoadDrive = async () => {
    setLoadingDrive(true);
    setError('');
    try {
      const res = await apiClient.listHostDriveSpreadsheets(hostSession);
      setDriveFiles(res.files);
      setDriveAccessToken(res.accessToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Google Drive spreadsheets');
    } finally {
      setLoadingDrive(false);
    }
  };

  const handleImport = async (spreadsheetIdOrUrl: string, targetKey: string) => {
    if (!spreadsheetIdOrUrl.trim()) return;
    setImportingTarget(targetKey);
    setError('');
    try {
      const result = await apiClient.importParty(hostSession, spreadsheetIdOrUrl, {
        passcode: passcode.trim() || undefined,
        driveAccessToken,
      });
      onImported(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import spreadsheet');
      setImportingTarget(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#EAF7F4] border border-[#C1E9DF] text-[#1E5E52] shrink-0">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold text-[#232B38]">{t('importPartyTitle')}</h2>
              <p className="text-xs text-[#5C6B7F]">{hostSession.email || hostSession.name}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA] disabled:opacity-40"
            aria-label={t('close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm text-[#5C6B7F] leading-relaxed">{t('importPartyDesc')}</p>

        {/* Browse Google Drive */}
        <div className="space-y-2.5">
          <button
            type="button"
            disabled={loadingDrive || isBusy}
            onClick={handleLoadDrive}
            className="tap-pop w-full inline-flex items-center justify-center gap-2 rounded-2xl border border-[#C1E9DF] bg-[#EAF7F4] px-4 py-2.5 text-sm font-extrabold text-[#1E5E52] hover:bg-[#D7F0E9] disabled:opacity-50"
          >
            {loadingDrive ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FolderSearch className="h-4 w-4" />
            )}
            <span>{loadingDrive ? t('loadingDriveSheets') : t('loadDriveSheetsBtn')}</span>
          </button>

          {driveFiles !== null && (
            <div className="space-y-2 max-h-52 overflow-y-auto pr-0.5">
              {driveFiles.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F3F6FA] p-4 text-center text-xs font-semibold text-[#5C6B7F]">
                  {t('noDriveSheetsFound')}
                </div>
              ) : (
                driveFiles.map((file) => {
                  const isActive = activeSet.has(file.id);
                  const isThisImporting = importingTarget === file.id;
                  return (
                    <div
                      key={file.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-extrabold text-[#232B38]">
                          {file.name}
                        </div>
                        {file.modifiedTime && (
                          <div className="text-[11px] font-semibold text-[#5C6B7F]">
                            {new Date(file.modifiedTime).toLocaleDateString()}
                          </div>
                        )}
                      </div>
                      {isActive ? (
                        <span className="rounded-full border border-[#C1E9DF] bg-[#EAF7F4] px-2.5 py-1 text-[11px] font-extrabold text-[#1E5E52] shrink-0">
                          {t('alreadyImportedBadge')}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleImport(file.id, file.id)}
                          className="tap-pop inline-flex items-center gap-1 rounded-xl bg-[#232B38] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-[#333E50] disabled:opacity-50 shrink-0"
                        >
                          {isThisImporting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>{isThisImporting ? t('importing') : t('importBtn')}</span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Manual URL / ID + Optional Passcode */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleImport(manualInput, 'manual');
          }}
          className="space-y-3 pt-3 border-t border-[#E2E8F0]"
        >
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
              {t('orPasteSheetUrl')}
            </label>
            <input
              type="text"
              value={manualInput}
              disabled={isBusy}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder={t('importSheetInputPlaceholder')}
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#1E5E52] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
              {t('importPasscodeLabel')}
            </label>
            <input
              type="text"
              value={passcode}
              disabled={isBusy}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={t('importPasscodePlaceholder')}
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#1E5E52] focus:bg-white focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-[#FFD8CC] bg-[#FFF2EE] px-3 py-2 text-xs font-bold text-[#C2412B]">
              {error}
            </div>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="tap-pop flex-1 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] py-2.5 text-sm font-extrabold text-[#232B38] hover:bg-[#E8EEF5] disabled:opacity-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={!manualInput.trim() || isBusy}
              className="tap-pop flex-1 inline-flex items-center justify-center gap-1.5 rounded-2xl bg-[#232B38] py-2.5 text-sm font-extrabold text-white hover:bg-[#333E50] disabled:opacity-50"
            >
              {importingTarget === 'manual' && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{importingTarget === 'manual' ? t('importing') : t('importPartyBtn')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
