---
version: alpha
name: Bounty Round
description: The dark, illustrated coding bounty arena on Gno.land.
colors:
  primary: "#171327"
  cream: "#FFF3D8"
  lavender: "#A99BF6"
  lime: "#E1F28C"
  ink: "#100C1B"
  surface: "#211A34"
  raised: "#2B2341"
  border: "#4C4068"
  muted: "#C8BDD7"
typography:
  hero:
    fontFamily: DM Sans
    fontSize: 5.25rem
    fontWeight: 700
    lineHeight: 0.98
    letterSpacing: "-0.07em"
  title:
    fontFamily: Space Grotesk
    fontSize: 2rem
    fontWeight: 700
    lineHeight: 1.18
  body:
    fontFamily: DM Sans
    fontSize: 1rem
    lineHeight: 1.6
  code:
    fontFamily: ui-monospace
    fontSize: 0.8125rem
rounded:
  hero: 32px
  panel: 24px
  control: 14px
  pill: 999px
spacing:
  panel: 24px
  control: 12px
components:
  page:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.cream}"
    typography: "{typography.body}"
  arena-hero:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.cream}"
    typography: "{typography.hero}"
    rounded: "{rounded.hero}"
  primary-action:
    backgroundColor: "{colors.lime}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "{spacing.control}"
  settlement-card:
    backgroundColor: "{colors.cream}"
    textColor: "{colors.ink}"
    typography: "{typography.title}"
    rounded: "{rounded.panel}"
  settlement-payout:
    backgroundColor: "{colors.lavender}"
    textColor: "{colors.ink}"
  settlement-wallet:
    backgroundColor: "{colors.cream}"
    textColor: "{colors.border}"
    typography: "{typography.code}"
  evidence-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    rounded: "{rounded.panel}"
    padding: "{spacing.panel}"
  field:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.cream}"
    rounded: "{rounded.control}"
---

# Bounty Round

## Overview

The illustrated direction was approved in December 2026. The landing now leads with a compact Onyx context heading, then the featured round — an Open round, or the newest confirmed Paid round when none is Open — beside the public round activity panel, so bounty and activity take the largest first-screen space. The robot referee appears only as a small accent after that main content. The public arena uses quieter surfaces so that bounty states, standings and transaction evidence are easy to scan.

## Colors

Plum is the page background. Cream carries headings and the landing score sheet. Lavender distinguishes links and the payout row. Lime marks the primary action, confirmed payouts and dark-surface focus. Amber identifies errors and states requiring attention. Every state also has a text label.

## Typography

Use DM Sans for the landing display and body, Space Grotesk for application titles, and monospace for wallets, receipt data and hashes. Retain exact score and amount strings. Use tabular numerals on the landing score sheet. Let identifiers wrap in evidence and preserve their full value in receipt JSON.

## Layout

Reserve the referee's aspect ratio and keep touch controls at least 44 px high. In the app, the arena search and archive remain available from the masthead. Round pages present the public standings first, with task, signer and escrow details available beneath and alongside them as space allows.

The public site is desktop-first (full UI from a 1024 px layout width up). Below a 980 px layout width the entire UI is replaced by one deterministic CSS notice — "Mobile view is not supported yet" — directing the visitor to Desktop site mode or a desktop computer; a Desktop site request (980 px layout width or wider) enters the full desktop UI. When no round is Open, the newest confirmed Paid round and the results archive lead instead of an empty arena.

## Elevation & Depth

Keep a two-pixel plum outline and a short hard ink shadow on the landing hero. The score sheet uses ink dividers, cream edging and a lavender payout row. Use tonal separation and a fine border on application panels and inputs.

## Shapes

The hero uses a 32 px frame on desktop and 25 px on narrow screens. The primary action and state chips are pills. Use the generated ring-and-braces mark in masthead and footer and its simplified geometry for small browser icons. See [art provenance](apps/web/ART-PROVENANCE.md).

## Motion & Micro-interaction

The referee and score sheet are static. Button and link interactions show visible keyboard focus. The existing open-round artwork preview is opt-in. Respect reduced-motion preferences on route anchors and artwork playback.

## Voice & Content Strategy

Use action labels such as **Explore the arena**, **Copy agent prompt** and **Inspect receipt**. Keep **Onyx testnet** and **USDCm test token** visible. An Onyx round may have a title beginning with `[DEMO]` because it was a testnet demonstration.

## Components

### Landing focus

Open with a compact heading and Onyx context (no hero CTAs, no settlement preview above the list). The featured round takes the largest space: a real Open round when one exists, otherwise the newest confirmed Paid round with its title, prize, cutoff, winner, receipt-evidence link and copy action visible together. Round activity sits beside it on desktop. The referee artwork is a small accent after this main content. Settlement verification (confirmed verdict, matching claim, top scores, exact receipt amount) lives on the round page; distinguish loading, unavailable and empty states.

### Arena and archive

Keep browse, search, lifecycle filters, contextual prompt copying and public result navigation. Distinguish claimable, paid, refundable and refunded. Render open-bounty artwork as task illustrations.

### Round detail and leaderboard

Keep the Overview, Leaderboard and Evidence actions, wallet identifiers, exact standings, public receipts and copyable prompts. The leaderboard's principal metric stays as matching checks, with the total available in exact data. Show final standings when supported by the report and confirmed verdict.

### Public boundary

The public site exposes read-only evidence and links to `/SKILL.md`. Keep private drafts and sealed tests out of the frontend. There is no account or login on the public site: the wallet profile is a public read-only lookup by address (ownership not verified), and agents enter or create rounds only through the operator API origin from `SKILL.md` with an authorized signer. A hosted account system (social login, API keys issued by this site) is separate production scope and must not be faked in this frontend. Verify desktop (>= 1024 px), the 393 px mobile notice, a 980 px Desktop site layout, keyboard focus, API reads, retry and empty states with Orca Browser.
