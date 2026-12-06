# Let's Party — Visual Design System (`DESIGN.md`)

**Visual World:** Dreamy Japanese Summer Film (Airy, Sunlit, Effortless)  
**Mode:** Operate (mobile-first group coordination, date finding, expense logging, settlement checklist)  
**UX Invariant:** All existing flows, tabs, bilingual copy (`en` / `zh-TW`), and iOS-safe clipboard behavior remain crisp and immediately scannable.

---

## 1. Color Roles & Tokens

| Role | Token / Hex | Usage | Contrast Guarantee |
| --- | --- | --- | --- |
| **Summer Sky Ground** | `#F7FAFC` + sunlit sky (`#BAE6FD`) & peach (`#FED7C3`) top wash | Page canvas (bright, airy, zero beige/cream or heavy dark bars) | `#232B38` ink (>12:1) |
| **Frosted Floating Card** | `rgba(255,255,255,0.92)` (`backdrop-blur-md`) | Cards, modals, frosted header & mobile bottom nav | `#232B38` / `#5C6B7F` (>5.2:1) |
| **Soft Well / Input** | `#F3F6FA` (`border #E2E8F0`) | Inputs, unselected calendar days, checklist rows | `#232B38` / `#5C6B7F` |
| **Sunset Coral** | `#C2412B` (`#A63521` hover, `#FFF2EE` soft) | Primary CTAs, active bottom-nav highlight, personal date selection, split chips | `#FFFFFF` on `#C2412B` (~5.1:1) |
| **Coastal Sage-Teal** | `#E6F6F2` → `#B7E7DB` → `#27796A` → `#1F6357` | 5-step availability heatmap, confirmed dates, net positive balances, Copy Summary CTA | `#1E5E52` on light mint; `#FFFFFF` on `#27796A` / `#1F6357` |
| **Summer Sky Blue** | `#2F7AA3` (`#EBF5FB` soft, `#235A78` ink) | Continuous date-range spotlight preview + `Paid` settlement pills | `#FFFFFF` on `#2F7AA3` (~4.75:1) |
| **Soft Sunlight** | `#FEF6E0` (`border #F6DF9F`, `#8A5A10` ink) | `Planning` / `Pending` status pills, best-date crowns, range sequence badges | `#8A5A10` on `#FEF6E0` (~5.4:1) |

---

## 2. Typography
- **Single Family:** `Nunito` (weights 500, 600, 700, 800) with system + `Noto Sans TC` / `PingFang TC` fallbacks.
- **Numerals:** `tabular-nums` on prices, calendar day numbers, and headcount ratios. No monospace costume styling.

---

## 3. Restraint & Atmosphere
1. **Zero dark-navy slabs or fake retro props:** Airy frosted glass header and mobile bottom nav (`bg-white/88 backdrop-blur-xl`), dreamy sky-to-peach postcard hero, and serene morning Total Spent banner.
2. **2-Color Clarity (+ Sky Spotlight):** Sunset Coral owns personal action & selection; Coastal Sage owns group consensus & money owed back; Summer Sky Blue highlights continuous date-range previews cleanly with numbered badges (`1`, `2`, `3`…) and gentle dimming of non-matching days.
