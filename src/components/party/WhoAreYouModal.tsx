import { useState } from 'react';
import { UserPlus, X } from 'lucide-react';
import type { Member } from '@shared/types';
import { useI18n } from '@/i18n';

interface WhoAreYouModalProps {
  members: Member[];
  canDismiss: boolean;
  onSelectExisting: (memberId: string) => void;
  onJoinNew: (displayName: string) => Promise<void>;
  onClose: () => void;
}

export function WhoAreYouModal({
  members,
  canDismiss,
  onSelectExisting,
  onJoinNew,
  onClose,
}: WhoAreYouModalProps) {
  const { t } = useI18n();
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const activeMembers = members.filter((m) => m.isActive);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onJoinNew(newName.trim());
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-[#232B38]">{t('whoAreYouTitle')}</h2>
            <p className="text-xs text-[#5C6B7F] mt-0.5">{t('whoAreYouDesc')}</p>
          </div>
          {canDismiss && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {activeMembers.length > 0 && (
          <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto py-1">
            {activeMembers.map((m) => (
              <button
                key={m.memberId}
                type="button"
                onClick={() => onSelectExisting(m.memberId)}
                className="tap-pop inline-flex items-center gap-2 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2 text-sm font-bold text-[#232B38] hover:border-[#C2412B] hover:bg-[#FFF2EE]"
              >
                <span
                  className="h-3 w-3 rounded-full shrink-0"
                  style={{ backgroundColor: m.avatarColor }}
                />
                <span>{m.displayName}</span>
                {m.isHost && (
                  <span className="rounded-full bg-[#FEF6E0] border border-[#F6DF9F] px-2 py-0.5 text-[10px] font-bold text-[#8A5A10]">
                    {t('hostTag')}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleJoin} className="pt-2 border-t border-[#E2E8F0] flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('newMemberPlaceholder')}
            className="flex-1 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-2.5 text-sm font-semibold text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newName.trim() || submitting}
            className="tap-pop inline-flex items-center gap-1.5 rounded-2xl bg-[#C2412B] px-4 py-2.5 text-sm font-extrabold text-white hover:bg-[#A63521] disabled:opacity-40"
          >
            <UserPlus className="h-4 w-4" />
            <span>{t('joinAsNewBtn')}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
