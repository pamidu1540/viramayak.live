// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK'26 — Official Sponsor Data Source
 *
 * NOTE: All sponsor data for the entire website lives in this ONE file.
 * Adding, removing, or updating a sponsor here automatically updates:
 *   1. Full Sponsors Page (/sponsors and /sponsors/)
 *   2. Homepage Top-Tier Band (Platinum + Gold + "All partners" link)
 *   3. Sitewide Footer (HNB Platinum mark with utm_medium=footer)
 *   4. Ticket / Registration CTA Placements (HNB mark with utm_medium=sponsor_page)
 *
 * Rules:
 *   - Logo paths are relative to site root (e.g. 'assets/sponsors/<slug>.<ext>')
 *   - Missing logos should be set to null or empty string '' -> automatically renders a marked placeholder card
 *   - Base URLs marked TODO are placeholders (https://example.lk/...) to be replaced with real links
 *   - Outbound links automatically receive UTM campaign tags via buildSponsorUrl()
 *   - Hidden entries (hidden: true) will not render on the live site (e.g. Mr. Chamod on hold)
 *   - KottuMee, Kandy, Unilever, Burger King are unconfirmed and MUST NOT be added here until confirmed
 */

const VIRAMAYAK_SPONSOR_TIERS = [
  {
    id: 'platinum',
    name: 'Platinum Partner',
    label: 'PRINCIPAL PRESENTING PARTNER',
    cardsPerRow: 1,
    maxHeight: 96,
    isSeparateBand: false
  },
  {
    id: 'gold',
    name: 'Gold Partner',
    label: 'DISTINGUISHED PATRON',
    cardsPerRow: 1,
    maxHeight: 80,
    isSeparateBand: false
  },
  {
    id: 'youth',
    name: 'Youth Partners',
    label: 'EMPOWERING STUDENT ARTISTRY',
    cardsPerRow: 2,
    maxHeight: 64,
    isSeparateBand: false
  },
  {
    id: 'banner',
    name: 'Banner Partners',
    label: 'OFFICIAL BANNER ALLIES',
    cardsPerRow: 3,
    maxHeight: 48,
    isSeparateBand: false
  },
  {
    id: 'supporting',
    name: 'Supporting Partners',
    label: 'INDUSTRY & COMMUNITY CONTRIBUTORS',
    cardsPerRow: 4,
    maxHeight: 40,
    isSeparateBand: false
  },
  {
    id: 'event',
    name: 'Event Partners',
    label: 'OFFICIAL EXPERIENCE & HOSPITALITY PARTNERS',
    cardsPerRow: 4,
    maxHeight: 40,
    isSeparateBand: true // Separate band below the tiers
  }
];

const VIRAMAYAK_SPONSORS = [
  /* 1. PLATINUM PARTNER (1 card per row, full width, logo 96px, 50-60 words) */
  {
    name: 'Hatton National Bank (HNB)',
    slug: 'hnb',
    tier: 'platinum',
    logo: 'assets/sponsors/hnb.jpg',
    url: 'https://example.lk/hnb', // TODO: Replace placeholder URL with official HNB website link
    description: "Hatton National Bank PLC stands as one of Sri Lanka’s premier private sector commercial banks, driving financial empowerment, innovation, and sustainable community growth across the island. As our esteemed Platinum Partner for VIRAMAYAK’26, HNB proudly champions youth development, performing arts, and educational outreach through Project Sith Pawura, fostering transformative opportunities nationwide.",
    roleLabel: 'Official Banking & Platinum Partner',
    hidden: false
  },

  /* 2. GOLD PARTNER (1 card per row, full width, logo 80px, 35-45 words)
     ON HOLD: Marked hidden: true so it does NOT render until confirmed. */
  {
    name: 'Mr. Chamod',
    slug: 'mr-chamod',
    tier: 'gold',
    logo: null, // MISSING / ON HOLD
    url: 'https://example.lk/mr-chamod', // TODO: Replace placeholder URL
    description: "A distinguished benefactor and dedicated patron of youth leadership and culture, Mr. Chamod proudly supports VIRAMAYAK’26 as Gold Partner, empowering undergraduates of the Faculty of Engineering, University of Sri Jayewardenepura, to achieve artistic excellence and social impact.",
    roleLabel: 'Gold Partner',
    hidden: true // ON HOLD: Set to false once confirmed to immediately display
  },

  /* 3. YOUTH PARTNERS (2 cards per row, logo 64px, 25-30 words)
     Alphabetical: Barista, Fonterra, Industrial Coding Systems, Ms. Windhula, Viukon */
  {
    name: 'Barista',
    slug: 'barista',
    tier: 'youth',
    logo: 'assets/sponsors/barista.png',
    url: 'https://example.lk/barista', // TODO: Replace placeholder URL with official Barista website link
    description: "Sri Lanka’s largest and premier cafe chain, Barista fosters vibrant youth connections and community spirit, proudly supporting VIRAMAYAK’26 to celebrate authentic creativity, memorable melodies, and student artistry.",
    roleLabel: null,
    hidden: false
  },
  {
    name: 'Fonterra',
    slug: 'fonterra',
    tier: 'youth',
    logo: 'assets/sponsors/fonterra.webp',
    url: 'https://example.lk/fonterra', // TODO: Replace placeholder URL with official Fonterra website link
    description: "A global dairy nutrition leader, Fonterra fuels Sri Lankan generations with wholesome vitality, partnering with VIRAMAYAK’26 to champion active young minds, wellness, and impactful community outreach initiatives.",
    roleLabel: null,
    hidden: false
  },
  {
    name: 'Industrial Coding Systems',
    slug: 'ics',
    tier: 'youth',
    logo: 'assets/sponsors/ics.png',
    url: 'https://example.lk/ics', // TODO: Replace placeholder URL with official ICS website link
    description: "Leading industrial coding, marking, and packaging solutions provider, ICS empowers manufacturing excellence across Sri Lanka, enthusiastically partnering with engineering undergraduates to foster musical harmony and national development.",
    roleLabel: null,
    hidden: false
  },
  {
    name: 'Ms. Windhula',
    slug: 'windhula',
    tier: 'youth',
    logo: null, // MISSING: Individual patron logo pending (renders clearly marked placeholder card)
    url: 'https://example.lk/windhula', // TODO: Replace placeholder URL
    description: "An inspiring youth advocate and passionate patron of higher education, Ms. Windhula champions the creative vision and philanthropic endeavors of USJ engineering students for VIRAMAYAK’26.",
    roleLabel: null,
    hidden: false
  },
  {
    name: 'Viukon',
    slug: 'viukon',
    tier: 'youth',
    logo: 'assets/sponsors/viukon.jpg',
    url: 'https://example.lk/viukon', // TODO: Replace placeholder URL with official Viukon website link
    description: "A contemporary lifestyle brand delivering quality essentials, Viukon partners with VIRAMAYAK’26 to inspire the next generation of creative minds and purposeful student initiatives across Sri Lanka.",
    roleLabel: null,
    hidden: false
  },

  /* 4. BANNER PARTNERS (3 cards per row, logo 48px, 15-20 words)
     Alphabetical: Thilakawardhana (Kiribathgoda), Winsor Watches */
  {
    name: 'Thilakawardhana (Kiribathgoda)',
    slug: 'thilakawardhana',
    tier: 'banner',
    logo: 'assets/sponsors/thilakawardhana.png',
    url: 'https://example.lk/thilakawardhana', // TODO: Replace placeholder URL with official Thilakawardhana website link
    description: "A household name in fashion and textiles, Thilakawardhana Kiribathgoda proudly dresses memorable moments and supports university arts.",
    roleLabel: null,
    hidden: false
  },
  {
    name: 'Winsor Watches',
    slug: 'winsor',
    tier: 'banner',
    logo: 'assets/sponsors/winsor.png',
    url: 'https://example.lk/winsor', // TODO: Replace placeholder URL with official Winsor Watches website link
    description: "Crafting timeless elegance and precision timepieces, Winsor Watches celebrates every fleeting melody of VIRAMAYAK’26.",
    roleLabel: null,
    hidden: false
  },

  /* 5. SUPPORTING PARTNERS (4 cards per row, logo 40px, description optional)
     Alphabetical: Budmatch, Keells, Protonest
     Descriptions omitted so cards collapse cleanly without empty gaps. */
  {
    name: 'Budmatch',
    slug: 'budmatch',
    tier: 'supporting',
    logo: null, // MISSING: Pending logo asset from sponsor (renders clearly marked placeholder card)
    url: 'https://example.lk/budmatch', // TODO: Replace placeholder URL
    description: '',
    roleLabel: null,
    hidden: false
  },
  {
    name: 'Keells',
    slug: 'keells',
    tier: 'supporting',
    logo: 'assets/sponsors/keells.png',
    url: 'https://example.lk/keells', // TODO: Replace placeholder URL
    description: '',
    roleLabel: null,
    hidden: false
  },
  {
    name: 'Protonest',
    slug: 'protonest',
    tier: 'supporting',
    logo: null, // MISSING: Pending logo asset from sponsor (renders clearly marked placeholder card)
    url: 'https://example.lk/protonest', // TODO: Replace placeholder URL
    description: '',
    roleLabel: null,
    hidden: false
  },

  /* 6. EVENT PARTNERS (4 cards per row, SEPARATE band, logo 40px, with role label)
     Alphabetical: Barista (Coffee), Dumbara (Hydration), Hemas / Kumarika, Pearl Bay */
  {
    name: 'Barista',
    slug: 'barista',
    tier: 'event',
    logo: 'assets/sponsors/barista.png',
    url: 'https://example.lk/barista', // TODO: Replace placeholder URL with official Barista website link
    description: '',
    roleLabel: 'Coffee Partner',
    hidden: false
  },
  {
    name: 'Dumbara',
    slug: 'dumbara',
    tier: 'event',
    logo: null, // MISSING: Pending logo asset from sponsor (renders clearly marked placeholder card)
    url: 'https://example.lk/dumbara', // TODO: Replace placeholder URL
    description: '',
    roleLabel: 'Hydration Partner',
    hidden: false
  },
  {
    name: 'Hemas / Kumarika',
    slug: 'hemas-kumarika',
    tier: 'event',
    logo: 'assets/sponsors/kumarika.png',
    url: 'https://example.lk/kumarika', // TODO: Replace placeholder URL with official Kumarika website link
    description: '',
    roleLabel: 'Hair Care Partner',
    hidden: false
  },
  {
    name: 'Pearl Bay',
    slug: 'pearlbay',
    tier: 'event',
    logo: 'assets/sponsors/pearlbay.png',
    url: 'https://example.lk/pearlbay', // TODO: Replace placeholder URL with official Pearl Bay website link
    description: '',
    roleLabel: 'Leisure Partner',
    hidden: false
  }
];

// Attach to window object for vanilla script tag compatibility
if (typeof window !== 'undefined') {
  window.VIRAMAYAK_SPONSOR_TIERS = VIRAMAYAK_SPONSOR_TIERS;
  window.VIRAMAYAK_SPONSORS = VIRAMAYAK_SPONSORS;
}

// Support CommonJS / ES modules if bundled later
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { VIRAMAYAK_SPONSOR_TIERS, VIRAMAYAK_SPONSORS };
}
