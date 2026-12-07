import { useState } from 'react';
import { ExternalLink, Trash2, X } from 'lucide-react';
import type { PartyState } from '@shared/types';
import { useI18n } from '@/i18n';
import { IS_MOCK_MODE } from '@/services/apiClient';
import { DeletePartyConfirmModal } from './DeletePartyConfirmModal';

interface HostControlsModalProps {
  state: PartyState;
  onUpdateSettings: (patch: {
    title?: string;
    description?: string;
    passcode?: string | null;
  }) => Promise<void>;
  onRemoveMember: (memberId: string) => Promise<void>;
  onDeleteParty: () => Promise<void>;
  onClose: () => void;
}

export function HostControlsModal({
  state,
  onUpdateSettings,
  onRemoveMember,
  onDeleteParty,
  onClose,
}: HostControlsModalProps) {
  const { t } = useI18n();
  const [title, setTitle] = useState(state.config.title);
  const [description, setDescription] = useState(state.config.description);
  const [newPasscode, setNewPasscode] = useState('');
  const [saving, setSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const activeMembers = state.members.filter((m) => m.isActive);

  if (showDeleteConfirm) {
    return (
      <DeletePartyConfirmModal
        partyCode={state.config.partyCode}
        title={state.config.title}
        onConfirm={onDeleteParty}
        onClose={() => setShowDeleteConfirm(false)}
      />
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateSettings({
        title,
        description,
        passcode: newPasscode.trim() ? newPasscode.trim() : undefined,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-[#232B38]">{t('hostControlsTitle')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!IS_MOCK_MODE && state.spreadsheetId && (
          <a
            href={`https://docs.google.com/spreadsheets/d/${state.spreadsheetId}`}
            target="_blank"
            rel="noreferrer"
            className="tap-pop flex items-center justify-between rounded-2xl border border-[#C1E9DF] bg-[#EAF7F4] px-4 py-3 text-sm font-extrabold text-[#1E5E52] hover:bg-[#D7F0E9]"
          >
            <span>{t('openGoogleSheet')}</span>
            <ExternalLink className="h-4 w-4" />
          </a>
        )}

        <form onSubmit={handleSave} className="space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
            {t('partySettings')}
          </h3>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm font-bold text-[#232B38]"
            placeholder={t('partyNameLabel')}
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm text-[#232B38]"
            placeholder={t('partyDescLabel')}
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={newPasscode}
              onChange={(e) => setNewPasscode(e.target.value)}
              className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm text-[#232B38]"
              placeholder={t('passcodeLabel')}
            />
            {state.hasPasscode && (
              <button
                type="button"
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onUpdateSettings({ passcode: null });
                    onClose();
                  } finally {
                    setSaving(false);
                  }
                }}
                className="tap-pop rounded-xl border border-[#FFD8CC] bg-[#FFF2EE] px-3 py-2 text-xs font-extrabold text-[#C2412B]"
              >
                {t('clearPasscode')}
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="tap-pop w-full rounded-2xl bg-[#232B38] py-2.5 text-sm font-extrabold text-white disabled:opacity-50"
          >
            {saving ? t('saving') : t('updateSettingsBtn')}
          </button>
        </form>

        <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
            {t('manageMembers')} ({activeMembers.length})
          </h3>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {activeMembers.map((m) => (
              <div
                key={m.memberId}
                className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2"
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: m.avatarColor }}
                  />
                  <span className="text-sm font-bold text-[#232B38]">{m.displayName}</span>
                  {m.isHost && (
                    <span className="rounded-full bg-[#FEF6E0] border border-[#F6DF9F] px-2 py-0.5 text-[10px] font-bold text-[#8A5A10]">
                      {t('hostTag')}
                    </span>
                  )}
                </div>
                {!m.isHost && (
                  <button
                    type="button"
                    onClick={() => onRemoveMember(m.memberId)}
                    className="tap-pop inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-extrabold text-[#C2412B] hover:bg-[#FFF2EE]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t('removeMember')}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2.5 pt-3 border-t border-[#E2E8F0]">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#C2412B]">
            {t('dangerZone')}
          </h3>
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#FFD8CC] bg-[#FFF2EE] p-3.5">
            <p className="text-xs font-semibold text-[#5C6B7F]">{t('deletePartyHint')}</p>
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="tap-pop inline-flex items-center gap-1.5 rounded-xl bg-[#C2412B] px-3 py-2 text-xs font-extrabold text-white hover:bg-[#A63521] shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t('deletePartyBtn')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
