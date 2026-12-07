export type PartyStatus = 'planning' | 'active' | 'settling' | 'settled';
export type DateMode = 'single' | 'range' | 'confirmed';
export type SettlementMode = 'simplified' | 'pairwise';
export type SettlementStatus = 'pending' | 'paid' | 'confirmed';
export type Locale = 'en' | 'zh-TW';
export type AuthMode = 'google' | 'guest';

export interface PartyConfig {
  partyCode: string;
  title: string;
  description: string;
  hostSub: string;
  hostMemberId: string;
  status: PartyStatus;
  dateMode: DateMode;
  candidateStartDate: string; // YYYY-MM-DD or ''
  candidateEndDate: string; // YYYY-MM-DD or ''
  targetDurationDays: number; // 0 = flexible
  confirmedStartDate: string; // YYYY-MM-DD or ''
  confirmedEndDate: string; // YYYY-MM-DD or ''
  baseCurrency: string;
  settlementMode: SettlementMode;
  createdAt: string;
  updatedAt: string;
}

export interface PartySummary {
  partyCode: string;
  title: string;
  hostSub: string;
  hostName: string;
  hostEmail: string;
  status: PartyStatus;
  dateMode: DateMode;
  baseCurrency: string;
  hasPasscode: boolean;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
  isLockedKey?: boolean;
}

export interface Member {
  memberId: string;
  displayName: string;
  isHost: boolean;
  avatarColor: string;
  joinedAt: string;
  isActive: boolean;
  authMode?: AuthMode;
}

export interface AvailabilityRecord {
  memberId: string;
  dates: string[]; // sorted YYYY-MM-DD (available)
  updatedAt: string;
}

export interface Expense {
  expenseId: string;
  item: string;
  paidByMemberId: string;
  originalAmount: string;
  currency: string;
  fxRate: string;
  baseAmountMinor: number;
  splitMemberIds: string[];
  receiptId: string;
  note: string;
  createdByMemberId: string;
  createdAt: string;
  updatedAt: string;
  isDeleted: boolean;
}

export interface ReceiptChunkPayload {
  mimeType: 'image/webp' | 'image/jpeg';
  byteSize: number;
  chunks: string[]; // 1..4 chunks, <= 45,000 chars each
}

export interface SettlementRecord {
  settlementId: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  mode: SettlementMode;
  status: SettlementStatus;
  markedByMemberId: string;
  markedAt: string;
  note: string;
}

export interface PartyState {
  isHost?: boolean;
  hasPasscode: boolean;
  hostName: string;
  currentMemberId?: string | null;
  config: PartyConfig;
  members: Member[];
  availability: AvailabilityRecord[];
  expenses: Expense[];
  settlements: SettlementRecord[];
}

export interface SingleDateStat {
  date: string;
  attendeeIds: string[];
  attendeeCount: number;
  intensity: 0 | 1 | 2 | 3 | 4;
  isBest: boolean;
}

export interface SingleDateHeatmapResult {
  days: SingleDateStat[];
  maxCount: number;
  bestDates: string[];
  respondingCount: number;
}

export interface ContinuousRangeStat {
  startDate: string;
  endDate: string;
  dayCount: number;
  attendeeIds: string[];
  attendeeCount: number;
  totalResponding: number;
}

export interface ContinuousRangeHeatmapResult {
  ranges: ContinuousRangeStat[];
  dayIntensity: Record<string, SingleDateStat>;
  maxAttendeeCount: number;
  respondingCount: number;
}

export interface MemberBalance {
  memberId: string;
  totalPaidMinor: number;
  totalShareMinor: number;
  netMinor: number; // > 0 means should receive; < 0 means owes
}

export interface ComputedTransfer {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
}

export interface PublicConfig {
  googleClientId: string;
  supportedCurrencies: string[];
}

export interface FxRateResponse {
  from: string;
  to: string;
  rate: string;
  source: string;
  fetchedAt: string;
}

export interface PasscodeChallenge {
  requiresPasscode: true;
  title: string;
  hostName: string;
  partyCode: string;
  encryptionVersion?: number;
  passcodeSalt?: string;
}

export interface EncryptedMemberWire {
  memberId: string;
  isHost: boolean;
  isActive: boolean;
  authMode: AuthMode;
  profilePayload: string;
  profileIv: string;
  joinedAt: string;
}

export interface EncryptedAvailabilityWire {
  memberId: string;
  datesPayload: string;
  datesIv: string;
  updatedAt: string;
}

export interface EncryptedExpenseWire {
  expenseId: string;
  receiptId: string;
  expensePayload: string;
  expenseIv: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedSettlementWire {
  settlementId: string;
  status: SettlementStatus;
  settlementPayload: string;
  settlementIv: string;
  updatedAt: string;
}

export interface EncryptedPartyEnvelope {
  encryptionVersion: 1;
  partyCode: string;
  isHost: boolean;
  hasPasscode: boolean;
  passcodeSalt: string;
  wrappedPartyKey: string;
  status: PartyStatus;
  currentMemberId: string | null;
  configPayload: string;
  configIv: string;
  createdAt: string;
  updatedAt: string;
  members: EncryptedMemberWire[];
  availability: EncryptedAvailabilityWire[];
  expenses: EncryptedExpenseWire[];
  settlements: EncryptedSettlementWire[];
}

export interface EncryptedPartySummaryRow {
  encryptionVersion: 1;
  partyCode: string;
  hostSub: string;
  status: PartyStatus;
  hasPasscode: boolean;
  memberCount: number;
  configPayload: string;
  configIv: string;
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedReceiptResponse {
  mimeType: 'image/webp' | 'image/jpeg';
  dataBase64: string;
  dataIv: string;
}
