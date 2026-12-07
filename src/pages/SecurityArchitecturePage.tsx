import { Link } from 'react-router-dom';
import { ArrowLeft, Database, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useI18n } from '@/i18n';

export function SecurityArchitecturePage() {
  const { t } = useI18n();

  const cannotSeeList = t('archCannotSeeItems').split(' · ');
  const canSeeList = t('archCanSeeItems').split(' · ');

  const specs = [
    { title: t('archSpecCipher'), desc: t('archSpecCipherDesc') },
    { title: t('archSpecAad'), desc: t('archSpecAadDesc') },
    { title: t('archSpecKdf'), desc: t('archSpecKdfDesc') },
    { title: t('archSpecTransport'), desc: t('archSpecTransportDesc') },
  ];

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16 pt-6 space-y-6">
      <div className="flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[#5C6B7F] hover:text-[#232B38]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('backHome')}</span>
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C1E9DF] bg-[#EAF7F4] px-3 py-1 text-xs font-extrabold text-[#1E5E52]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#27796A]" />
          <span>{t('e2eeBadge')}</span>
        </span>
      </div>

      {/* Header */}
      <section className="relative overflow-hidden rounded-3xl border border-white bg-gradient-to-br from-[#DDF1FC] via-[#FFF4E8] to-[#FDE2D4] p-6 sm:p-7 shadow-md shadow-sky-900/5 space-y-2">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#232B38]">
          {t('archPageTitle')}
        </h1>
        <p className="text-sm font-semibold text-[#5C6B7F] max-w-2xl leading-relaxed">
          {t('archPageSubtitle')}
        </p>
      </section>

      {/* Diagram 1: System & Trust Boundary */}
      <section className="summer-card rounded-3xl p-5 sm:p-6 space-y-3">
        <h2 className="text-base font-extrabold text-[#232B38]">{t('archDiagram1Title')}</h2>
        <p className="text-xs leading-relaxed text-[#5C6B7F]">{t('archDiagram1Caption')}</p>

        <div className="rounded-2xl border border-[#E2E8F0] bg-[#F7FAFC] p-3 sm:p-4">
          <svg
            viewBox="0 0 760 285"
            className="w-full h-auto"
            role="img"
            aria-label={t('archDiagram1Title')}
          >
            <defs>
              <marker
                id="arrow-blue"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#2F7AA3" />
              </marker>
              <marker
                id="arrow-coral"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#C2412B" />
              </marker>
            </defs>

            {/* Browser Trust Zone */}
            <rect
              x="12"
              y="14"
              width="316"
              height="256"
              rx="18"
              fill="#EAF7F4"
              stroke="#B7E7DB"
              strokeWidth="2"
            />
            <text x="28" y="38" fontSize="12" fontWeight="800" fill="#1E5E52">
              BROWSER TRUST ZONE (Your Device)
            </text>

            {/* Plaintext UI box */}
            <rect
              x="28"
              y="54"
              width="284"
              height="54"
              rx="12"
              fill="#FFFFFF"
              stroke="#C1E9DF"
              strokeWidth="1.5"
            />
            <text x="44" y="77" fontSize="12.5" fontWeight="800" fill="#232B38">
              Plaintext Squad Data
            </text>
            <text x="44" y="95" fontSize="10.5" fontWeight="600" fill="#5C6B7F">
              Title, names, dates, expenses, receipts
            </text>

            {/* Web Crypto box */}
            <rect
              x="28"
              y="124"
              width="284"
              height="54"
              rx="12"
              fill="#FFFFFF"
              stroke="#C1E9DF"
              strokeWidth="1.5"
            />
            <text x="44" y="147" fontSize="12.5" fontWeight="800" fill="#232B38">
              Web Crypto (AES-256-GCM + AAD)
            </text>
            <text x="44" y="165" fontSize="10.5" fontWeight="600" fill="#5C6B7F">
              Encrypts on write · Decrypts on read
            </text>

            {/* Secret SquadKey box */}
            <rect
              x="28"
              y="194"
              width="284"
              height="60"
              rx="12"
              fill="#FFF2EE"
              stroke="#FFD8CC"
              strokeWidth="1.5"
            />
            <text x="44" y="217" fontSize="12" fontWeight="800" fill="#A83825">
              256-bit SquadKey (#k=...)
            </text>
            <text x="44" y="235" fontSize="10" fontWeight="600" fill="#8A5A10">
              Saved in localStorage · URL # never sent
            </text>

            {/* Vertical arrows inside Browser */}
            <line
              x1="170"
              y1="108"
              x2="170"
              y2="122"
              stroke="#27796A"
              strokeWidth="2"
              markerEnd="url(#arrow-blue)"
            />
            <line
              x1="170"
              y1="194"
              x2="170"
              y2="180"
              stroke="#C2412B"
              strokeWidth="2"
              markerEnd="url(#arrow-coral)"
            />

            {/* Network Arrow */}
            <line
              x1="330"
              y1="148"
              x2="430"
              y2="148"
              stroke="#2F7AA3"
              strokeWidth="2.5"
              markerEnd="url(#arrow-blue)"
            />
            <rect
              x="336"
              y="112"
              width="88"
              height="30"
              rx="8"
              fill="#EBF5FB"
              stroke="#C5E2F5"
              strokeWidth="1"
            />
            <text x="380" y="125" textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#235A78">
              HTTPS Only
            </text>
            <text x="380" y="137" textAnchor="middle" fontSize="9" fontWeight="700" fill="#235A78">
              Ciphertext + IV
            </text>
            <text x="380" y="167" textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#C2412B">
              No #k= key sent
            </text>

            {/* Zero-Knowledge Server Zone */}
            <rect
              x="436"
              y="14"
              width="312"
              height="256"
              rx="18"
              fill="#F3F6FA"
              stroke="#CBD5E1"
              strokeWidth="2"
              strokeDasharray="6 4"
            />
            <text x="452" y="38" fontSize="12" fontWeight="800" fill="#5C6B7F">
              ZERO-KNOWLEDGE SERVER ZONE
            </text>

            {/* Pages Functions */}
            <rect
              x="452"
              y="54"
              width="280"
              height="62"
              rx="12"
              fill="#FFFFFF"
              stroke="#E2E8F0"
              strokeWidth="1.5"
            />
            <text x="468" y="78" fontSize="12.5" fontWeight="800" fill="#232B38">
              Cloudflare Pages Functions
            </text>
            <text x="468" y="96" fontSize="10.5" fontWeight="600" fill="#5C6B7F">
              Auth gate, status locks &amp; routing only
            </text>

            {/* Arrow down to D1 */}
            <line
              x1="592"
              y1="116"
              x2="592"
              y2="142"
              stroke="#2F7AA3"
              strokeWidth="2"
              markerEnd="url(#arrow-blue)"
            />

            {/* D1 Database */}
            <rect
              x="452"
              y="146"
              width="280"
              height="108"
              rx="12"
              fill="#FFFFFF"
              stroke="#E2E8F0"
              strokeWidth="1.5"
            />
            <text x="468" y="170" fontSize="12.5" fontWeight="800" fill="#232B38">
              Cloudflare D1 (SQLite)
            </text>
            <text x="468" y="190" fontSize="10.5" fontWeight="700" fill="#5C6B7F">
              • Opaque *_payload + *_iv blobs
            </text>
            <text x="468" y="208" fontSize="10.5" fontWeight="700" fill="#5C6B7F">
              • Encrypted receipt data_base64
            </text>
            <text x="468" y="226" fontSize="10.5" fontWeight="700" fill="#5C6B7F">
              • squad_code, status, wrapped_squad_key
            </text>
            <text x="468" y="243" fontSize="10" fontWeight="800" fill="#C2412B">
              Cannot decrypt any squad content
            </text>
          </svg>
        </div>
      </section>

      {/* Diagram 2: Passcode Key-Wrapping */}
      <section className="summer-card rounded-3xl p-5 sm:p-6 space-y-3">
        <h2 className="text-base font-extrabold text-[#232B38]">{t('archDiagram2Title')}</h2>
        <p className="text-xs leading-relaxed text-[#5C6B7F]">{t('archDiagram2Caption')}</p>

        <div className="rounded-2xl border border-[#E2E8F0] bg-[#F7FAFC] p-3 sm:p-4">
          <svg
            viewBox="0 0 760 220"
            className="w-full h-auto"
            role="img"
            aria-label={t('archDiagram2Title')}
          >
            <defs>
              <marker
                id="arrow-kdf"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#27796A" />
              </marker>
            </defs>

            {/* Passcode + Salt */}
            <rect
              x="16"
              y="72"
              width="144"
              height="74"
              rx="14"
              fill="#FEF6E0"
              stroke="#F6DF9F"
              strokeWidth="1.5"
            />
            <text x="88" y="102" textAnchor="middle" fontSize="12" fontWeight="800" fill="#8A5A10">
              Passcode + Salt
            </text>
            <text x="88" y="122" textAnchor="middle" fontSize="10" fontWeight="600" fill="#8A5A10">
              Entered in browser
            </text>

            <line
              x1="160"
              y1="109"
              x2="196"
              y2="109"
              stroke="#27796A"
              strokeWidth="2"
              markerEnd="url(#arrow-kdf)"
            />

            {/* PBKDF2 + HKDF */}
            <rect
              x="202"
              y="62"
              width="156"
              height="94"
              rx="14"
              fill="#EAF7F4"
              stroke="#B7E7DB"
              strokeWidth="1.5"
            />
            <text x="280" y="92" textAnchor="middle" fontSize="12" fontWeight="800" fill="#1E5E52">
              PBKDF2-SHA256
            </text>
            <text x="280" y="110" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#27796A">
              310,000 iterations
            </text>
            <text x="280" y="132" textAnchor="middle" fontSize="11.5" fontWeight="800" fill="#1E5E52">
              + HKDF Split
            </text>

            {/* Branch Top -> AuthVerifier */}
            <path
              d="M 358 88 L 410 56"
              fill="none"
              stroke="#27796A"
              strokeWidth="2"
              markerEnd="url(#arrow-kdf)"
            />
            <rect
              x="416"
              y="18"
              width="328"
              height="72"
              rx="14"
              fill="#EBF5FB"
              stroke="#C5E2F5"
              strokeWidth="1.5"
            />
            <text x="434" y="44" fontSize="12" fontWeight="800" fill="#235A78">
              AuthVerifier → Sent to Server API
            </text>
            <text x="434" y="64" fontSize="10.5" fontWeight="600" fill="#235A78">
              Hashed with salted SHA-256 to unlock API requests
            </text>

            {/* Branch Bottom -> WrapKey */}
            <path
              d="M 358 130 L 410 162"
              fill="none"
              stroke="#27796A"
              strokeWidth="2"
              markerEnd="url(#arrow-kdf)"
            />
            <rect
              x="416"
              y="124"
              width="328"
              height="78"
              rx="14"
              fill="#FFF2EE"
              stroke="#FFD8CC"
              strokeWidth="1.5"
            />
            <text x="434" y="150" fontSize="12" fontWeight="800" fill="#A83825">
              WrapKey → Stays in Browser Only
            </text>
            <text x="434" y="169" fontSize="10.5" fontWeight="600" fill="#8A5A10">
              Unwraps wrapped_squad_key from D1 into SquadKey
            </text>
            <text x="434" y="186" fontSize="10" fontWeight="700" fill="#C2412B">
              Raw passcode &amp; WrapKey never leave device
            </text>
          </svg>
        </div>
      </section>

      {/* Section 3: Data Boundary Comparison */}
      <section className="space-y-3">
        <h2 className="text-base font-extrabold text-[#232B38] px-1">{t('archBoundaryTitle')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-3xl border border-[#C1E9DF] bg-[#EAF7F4] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#1E5E52]">
              <Lock className="h-4 w-4 text-[#27796A] shrink-0" />
              <span>{t('archCannotSeeTitle')}</span>
            </div>
            <ul className="space-y-1.5 text-xs font-semibold text-[#1E5E52]/90">
              {cannotSeeList.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#27796A] shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-3xl border border-[#E2E8F0] bg-[#F3F6FA] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#232B38]">
              <Database className="h-4 w-4 text-[#5C6B7F] shrink-0" />
              <span>{t('archCanSeeTitle')}</span>
            </div>
            <ul className="space-y-1.5 text-xs font-semibold text-[#5C6B7F]">
              {canSeeList.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#8A99AD] shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Section 4: Cryptographic Primitives */}
      <section className="summer-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#C2412B]" />
          <h2 className="text-base font-extrabold text-[#232B38]">{t('archSpecTitle')}</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {specs.map((spec) => (
            <div
              key={spec.title}
              className="rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] p-4 space-y-1"
            >
              <div className="text-xs font-extrabold text-[#232B38]">{spec.title}</div>
              <p className="text-xs leading-relaxed text-[#5C6B7F]">{spec.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="pt-2 text-center">
        <Link
          to="/"
          className="tap-pop inline-flex items-center gap-2 rounded-2xl bg-[#232B38] px-5 py-3 text-sm font-extrabold text-white hover:bg-[#333E50]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('backHome')}</span>
        </Link>
      </div>
    </main>
  );
}
