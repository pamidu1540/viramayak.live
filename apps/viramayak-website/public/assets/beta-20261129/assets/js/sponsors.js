// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK'26 — Reusable Sponsor Component & UTM Tracking Engine
 * Powers all 4 placements:
 *   1. Full Sponsors Page (/sponsors & /sponsors/)
 *   2. Homepage Top-Tier Band (above footer, Platinum + Gold + "All partners" link)
 *   3. Sitewide Footer (HNB mark alone with utm_medium=footer)
 *   4. Ticket / Registration Page (HNB mark near CTA button)
 */

(function (global) {
  'use strict';

  /**
   * Helper: Build Outbound Sponsor URL with mandatory UTM parameters.
   * Format: ?utm_source=viramayak26&utm_medium=<medium>&utm_campaign=viramayak26&utm_content=<slug>
   * If baseUrl already contains a query string, appends with & instead of ?.
   *
   * @param {string} baseUrl - Base URL from data file (e.g. https://example.lk)
   * @param {string} slug - Canonical sponsor slug for tracking (e.g. 'hnb', 'barista')
   * @param {string} [medium='sponsor_page'] - UTM medium ('sponsor_page' or 'footer')
   * @returns {string} Fully tagged tracking URL
   */
  function buildSponsorUrl(baseUrl, slug, medium) {
    if (!baseUrl) return '#';
    const effectiveMedium = medium || 'sponsor_page';
    const effectiveSlug = slug || 'partner';

    const utmParams = [
      'utm_source=viramayak26',
      'utm_medium=' + encodeURIComponent(effectiveMedium),
      'utm_campaign=viramayak26',
      'utm_content=' + encodeURIComponent(effectiveSlug)
    ].join('&');

    // Handle trailing query characters cleanly
    if (baseUrl.endsWith('?') || baseUrl.endsWith('&')) {
      return baseUrl + utmParams;
    }

    const separator = baseUrl.indexOf('?') !== -1 ? '&' : '?';
    return baseUrl + separator + utmParams;
  }

  /**
   * Generate inline SVG markup for a clearly marked placeholder card
   * Used when a sponsor logo is pending/missing or fails to load.
   *
   * @param {string} sponsorName
   * @param {number} [height=48]
   * @returns {string} HTML markup
   */
  function createPlaceholderMarkup(sponsorName, height) {
    const safeHeight = Math.max(36, Math.min(height || 48, 80));
    return `
      <div class="sponsor-placeholder" style="--ph-height: ${safeHeight}px;" aria-label="${escapeHtml(sponsorName)} logo pending">
        <div class="sponsor-placeholder-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"></path>
          </svg>
        </div>
        <div class="sponsor-placeholder-meta">
          <span class="sponsor-placeholder-name">${escapeHtml(sponsorName)}</span>
          <span class="sponsor-placeholder-badge">Logo Pending</span>
        </div>
      </div>
    `;
  }

  /**
   * Reusable Sponsor Card Component
   * Renders a white/light card with full colour logo (or marked placeholder),
   * optional description, role label, and tracking link.
   *
   * @param {Object} sponsor - Sponsor data object from VIRAMAYAK_SPONSORS
   * @param {Object} [options={}] - Rendering options
   * @param {string} [options.variant='tier'] - 'tier' | 'homepage' | 'footer' | 'cta'
   * @param {string} [options.medium='sponsor_page'] - UTM medium ('sponsor_page' | 'footer')
   * @param {number} [options.maxHeight] - Max height for logo in pixels
   * @param {boolean} [options.showDescription=true] - Whether to render description
   * @param {boolean} [options.showRole=true] - Whether to render role label
   * @param {string} [options.basePath=''] - Relative path prefix for assets (e.g. '../' for subpages)
   * @returns {string} HTML string of the card
   */
  function renderSponsorCard(sponsor, options) {
    options = options || {};
    if (!sponsor || sponsor.hidden) return '';

    const variant = options.variant || 'tier';
    const medium = options.medium || (variant === 'footer' ? 'footer' : 'sponsor_page');
    const maxHeight = options.maxHeight || 64;
    const showDescription = options.showDescription !== false && Boolean(sponsor.description && sponsor.description.trim());
    const showRole = options.showRole !== false && Boolean(sponsor.roleLabel);
    const basePath = options.basePath || '';

    const outboundUrl = buildSponsorUrl(sponsor.url, sponsor.slug, medium);
    const hasLogo = Boolean(sponsor.logo && sponsor.logo.trim());
    const logoSrc = hasLogo ? (sponsor.logo.startsWith('/') ? sponsor.logo : basePath + sponsor.logo) : '';

    const cardClasses = [
      'sponsor-card',
      'sponsor-card--' + variant,
      'sponsor-tier--' + (sponsor.tier || 'general'),
      showDescription ? 'has-description' : 'no-description',
      showRole ? 'has-role' : 'no-role'
    ].join(' ');

    let logoMarkup = '';
    if (hasLogo) {
      logoMarkup = `
        <div class="sponsor-logo-box" style="--logo-max-h: ${maxHeight}px;" data-sponsor-name="${escapeHtml(sponsor.name)}" data-max-height="${maxHeight}">
          <img
            class="sponsor-logo-img"
            src="${escapeHtml(logoSrc)}"
            alt="${escapeHtml(sponsor.name)} logo"
            loading="lazy"
            decoding="async"
            style="max-height: ${maxHeight}px;"
            onerror="if(window.ViramayakSponsors&amp;&amp;window.ViramayakSponsors.handleImageError){window.ViramayakSponsors.handleImageError(this);}else{this.style.display='none';}"
          />
        </div>
      `;
    } else {
      logoMarkup = `
        <div class="sponsor-logo-box sponsor-logo-box--placeholder" style="--logo-max-h: ${maxHeight}px;">
          ${createPlaceholderMarkup(sponsor.name, maxHeight)}
        </div>
      `;
    }

    const roleMarkup = showRole ? `
      <div class="sponsor-role-badge">
        <span>${escapeHtml(sponsor.roleLabel)}</span>
      </div>
    ` : '';

    const descMarkup = showDescription ? `
      <div class="sponsor-desc-wrap">
        <p class="sponsor-description">${escapeHtml(sponsor.description)}</p>
      </div>
    ` : '';

    // Subtle external link indicator icon
    const extIndicator = `
      <span class="sponsor-card-ext" aria-hidden="true" title="Visit official site">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
          <polyline points="15 3 21 3 21 9"></polyline>
          <line x1="10" y1="14" x2="21" y2="3"></line>
        </svg>
      </span>
    `;

    return `
      <a
        href="${escapeHtml(outboundUrl)}"
        target="_blank"
        rel="noopener noreferrer"
        class="${cardClasses}"
        data-sponsor-slug="${escapeHtml(sponsor.slug)}"
        aria-label="${escapeHtml(sponsor.name)}${sponsor.roleLabel ? ' - ' + escapeHtml(sponsor.roleLabel) : ''} (Opens sponsor website in new tab)"
      >
        ${extIndicator}
        ${roleMarkup}
        ${logoMarkup}
        ${descMarkup}
      </a>
    `;
  }

  /**
   * Sort array of sponsors alphabetically by name
   */
  function sortAlphabetically(sponsors) {
    return sponsors.slice().sort(function (a, b) {
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }

  /**
   * Placement 1: Full Sponsors Page (/sponsors)
   * Renders all tiers in full with logos, descriptions, and role labels.
   *
   * @param {string|HTMLElement} target - Container element or ID
   * @param {Object} [options]
   */
  function renderSponsorsPage(target, options) {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (!el) return;

    options = options || {};
    const sponsors = (global.VIRAMAYAK_SPONSORS || []).filter(function (s) { return !s.hidden; });
    const tiers = global.VIRAMAYAK_SPONSOR_TIERS || [];
    const basePath = options.basePath || '';

    // Standard tiers and separate event partners band
    const standardTiers = tiers.filter(function (t) { return !t.isSeparateBand; });
    const separateTiers = tiers.filter(function (t) { return t.isSeparateBand; });

    let html = '';

    // 1. Standard Tiers Section
    html += '<div class="sponsors-tiers-container">';
    standardTiers.forEach(function (tier) {
      const tierSponsors = sortAlphabetically(sponsors.filter(function (s) { return s.tier === tier.id; }));
      if (tierSponsors.length === 0) return; // Keep clean if on-hold tier has 0 visible

      html += `
        <section class="sponsor-tier-section tier-section--${tier.id}" id="tier-${tier.id}">
          <header class="sponsor-tier-header">
            <p class="sponsor-tier-label">${escapeHtml(tier.label || tier.name)}</p>
            <h3 class="sponsor-tier-title">${escapeHtml(tier.name)}</h3>
            <div class="sponsor-tier-line" aria-hidden="true"><span></span><i></i><span></span></div>
          </header>
          <div class="sponsor-tier-grid grid-cols-${tier.cardsPerRow} grid-tier-${tier.id}">
            ${tierSponsors.map(function (s) {
              return renderSponsorCard(s, {
                variant: 'tier',
                medium: 'sponsor_page',
                maxHeight: tier.maxHeight,
                showDescription: true,
                showRole: false,
                basePath: basePath
              });
            }).join('')}
          </div>
        </section>
      `;
    });
    html += '</div>';

    // 2. Separate Event Partners Band Below Tiers
    if (separateTiers.length > 0) {
      separateTiers.forEach(function (tier) {
        const tierSponsors = sortAlphabetically(sponsors.filter(function (s) { return s.tier === tier.id; }));
        if (tierSponsors.length === 0) return;

        html += `
          <div class="sponsors-separate-band-wrap">
            <section class="sponsor-separate-band tier-section--${tier.id}" id="tier-${tier.id}">
              <header class="sponsor-tier-header">
                <p class="sponsor-tier-label">${escapeHtml(tier.label || 'OFFICIAL EVENT PARTNERS')}</p>
                <h3 class="sponsor-tier-title">${escapeHtml(tier.name)}</h3>
                <div class="sponsor-tier-line" aria-hidden="true"><span></span><i></i><span></span></div>
              </header>
              <div class="sponsor-tier-grid grid-cols-${tier.cardsPerRow} grid-tier-${tier.id}">
                ${tierSponsors.map(function (s) {
                  return renderSponsorCard(s, {
                    variant: 'tier',
                    medium: 'sponsor_page',
                    maxHeight: tier.maxHeight,
                    showDescription: true,
                    showRole: true,
                    basePath: basePath
                  });
                }).join('')}
              </div>
            </section>
          </div>
        `;
      });
    }

    el.innerHTML = html;
  }

  /**
   * Placement 2: Homepage Section (above footer)
   * Platinum band, then Gold row, plus "All partners" link to /sponsors.
   *
   * @param {string|HTMLElement} target - Container element or ID
   * @param {Object} [options]
   */
  function renderHomepageSponsors(target, options) {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (!el) return;

    options = options || {};
    const sponsors = (global.VIRAMAYAK_SPONSORS || []).filter(function (s) { return !s.hidden; });
    const tiers = global.VIRAMAYAK_SPONSOR_TIERS || [];
    const basePath = options.basePath || '';
    const sponsorsPageUrl = options.sponsorsPageUrl || '/sponsors/';

    const platinumTier = tiers.find(function (t) { return t.id === 'platinum'; }) || { id: 'platinum', name: 'Platinum Partner', label: 'PRINCIPAL PRESENTING PARTNER', maxHeight: 96 };
    const goldTier = tiers.find(function (t) { return t.id === 'gold'; }) || { id: 'gold', name: 'Gold Partner', label: 'DISTINGUISHED PATRON', maxHeight: 80 };

    const platinumSponsors = sortAlphabetically(sponsors.filter(function (s) { return s.tier === 'platinum'; }));
    const goldSponsors = sortAlphabetically(sponsors.filter(function (s) { return s.tier === 'gold'; }));

    let html = `
      <div class="homepage-sponsors-inner">
        <header class="sponsors-heading">
          <p class="sponsors-label">PROUDLY SUPPORTED BY</p>
          <h2 data-title="SPONSORS">SPONSORS</h2>
          <div class="sponsors-title-line" aria-hidden="true">
            <span></span>
            <i></i>
            <span></span>
          </div>
        </header>

        <!-- Platinum Band (Full Width) -->
        <div class="homepage-tier-band band-platinum">
          <p class="homepage-tier-subtitle">${escapeHtml(platinumTier.label)}</p>
          <div class="homepage-tier-grid grid-cols-1">
            ${platinumSponsors.map(function (s) {
              return renderSponsorCard(s, {
                variant: 'homepage',
                medium: 'sponsor_page',
                maxHeight: platinumTier.maxHeight,
                showDescription: true,
                showRole: true,
                basePath: basePath
              });
            }).join('')}
          </div>
        </div>
    `;

    // Gold Row (renders if any unhidden sponsors exist)
    if (goldSponsors.length > 0) {
      html += `
        <div class="homepage-tier-band band-gold">
          <p class="homepage-tier-subtitle">${escapeHtml(goldTier.label)}</p>
          <div class="homepage-tier-grid grid-cols-1">
            ${goldSponsors.map(function (s) {
              return renderSponsorCard(s, {
                variant: 'homepage',
                medium: 'sponsor_page',
                maxHeight: goldTier.maxHeight,
                showDescription: true,
                showRole: true,
                basePath: basePath
              });
            }).join('')}
          </div>
        </div>
      `;
    }

    // "All partners" Link Button
    html += `
        <div class="homepage-sponsors-action">
          <a href="${escapeHtml(sponsorsPageUrl)}" class="all-partners-button" aria-label="View all VIRAMAYAK'26 partners and sponsors">
            <span>VIEW ALL PARTNERS</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12"></line>
              <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
          </a>
        </div>
      </div>
    `;

    el.innerHTML = html;
  }

  /**
   * Placement 3: Sitewide Footer Sponsor
   * Renders HNB logo alone, small, linking out with utm_medium=footer.
   *
   * @param {string|HTMLElement} target - Container element or ID
   * @param {Object} [options]
   */
  function renderFooterSponsor(target, options) {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (!el) return;

    options = options || {};
    const sponsors = global.VIRAMAYAK_SPONSORS || [];
    const basePath = options.basePath || '';

    // Find HNB sponsor
    const hnb = sponsors.find(function (s) { return s.slug === 'hnb'; }) || {
      name: 'Hatton National Bank (HNB)',
      slug: 'hnb',
      tier: 'platinum',
      logo: null,
      url: 'https://example.lk/hnb',
      roleLabel: 'Official Banking Partner'
    };

    const cardMarkup = renderSponsorCard(hnb, {
      variant: 'footer',
      medium: 'footer',
      maxHeight: 32,
      showDescription: false,
      showRole: false,
      basePath: basePath
    });

    el.innerHTML = `
      <div class="footer-sponsor-unit" aria-label="Official Banking Partner HNB">
        <span class="footer-sponsor-label">PLATINUM PARTNER</span>
        ${cardMarkup}
      </div>
    `;
  }

  /**
   * Placement 4: Ticket / Registration Page Sponsor
   * Renders HNB logo near the call-to-action button, linking out with utm_medium=sponsor_page.
   *
   * @param {string|HTMLElement} target - Container element or ID
   * @param {Object} [options]
   */
  function renderTicketCtaSponsor(target, options) {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (!el) return;

    options = options || {};
    const sponsors = global.VIRAMAYAK_SPONSORS || [];
    const basePath = options.basePath || '';

    // Find HNB sponsor
    const hnb = sponsors.find(function (s) { return s.slug === 'hnb'; }) || {
      name: 'Hatton National Bank (HNB)',
      slug: 'hnb',
      tier: 'platinum',
      logo: null,
      url: 'https://example.lk/hnb',
      roleLabel: 'Official Banking Partner'
    };

    const cardMarkup = renderSponsorCard(hnb, {
      variant: 'cta',
      medium: 'sponsor_page',
      maxHeight: 40,
      showDescription: false,
      showRole: true,
      basePath: basePath
    });

    el.innerHTML = `
      <div class="ticket-cta-sponsor-wrap" aria-label="Sponsored by Platinum Partner HNB">
        <span class="ticket-cta-sponsor-label">POWERED BY OUR PLATINUM PARTNER</span>
        <div class="ticket-cta-sponsor-card-box">
          ${cardMarkup}
        </div>
      </div>
    `;
  }

  /**
   * Helper: Escape HTML string
   */
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Auto-initialize placements on DOMContentLoaded based on data attributes:
   *   data-viramayak-sponsors="page"
   *   data-viramayak-sponsors="homepage"
   *   data-viramayak-sponsors="footer"
   *   data-viramayak-sponsors="ticket-cta"
   */
  function autoInit() {
    // Detect if current page is in a subdirectory (e.g. /sponsors/index.html)
    const isSubdir = window.location.pathname.replace(/\/$/, '').split('/').length > 2 ||
                     window.location.pathname.indexOf('/sponsors/') !== -1 ||
                     window.location.pathname.indexOf('/tickets/') !== -1;
    const basePath = isSubdir ? '../' : '';

    // Full page
    document.querySelectorAll('[data-viramayak-sponsors="page"]').forEach(function (container) {
      renderSponsorsPage(container, { basePath: basePath });
    });

    // Homepage
    document.querySelectorAll('[data-viramayak-sponsors="homepage"]').forEach(function (container) {
      renderHomepageSponsors(container, {
        basePath: basePath,
        sponsorsPageUrl: isSubdir ? '/' : '/sponsors/'
      });
    });

    // Footer
    document.querySelectorAll('[data-viramayak-sponsors="footer"]').forEach(function (container) {
      renderFooterSponsor(container, { basePath: basePath });
    });

    // Ticket CTA
    document.querySelectorAll('[data-viramayak-sponsors="ticket-cta"]').forEach(function (container) {
      renderTicketCtaSponsor(container, { basePath: basePath });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  /**
   * Handle image load error cleanly by replacing with styled placeholder
   * @param {HTMLImageElement} img
   */
  function handleImageError(img) {
    if (!img) return;
    img.onerror = null;
    const box = img.closest ? img.closest('.sponsor-logo-box') : img.parentElement;
    if (box) {
      const name = box.getAttribute('data-sponsor-name') || 'Partner';
      const height = parseInt(box.getAttribute('data-max-height'), 10) || 48;
      box.classList.add('sponsor-logo-box--placeholder');
      box.innerHTML = createPlaceholderMarkup(name, height);
    } else {
      img.style.display = 'none';
    }
  }

  // Public API Export
  const ViramayakSponsors = {
    buildSponsorUrl: buildSponsorUrl,
    renderSponsorCard: renderSponsorCard,
    renderSponsorsPage: renderSponsorsPage,
    renderHomepageSponsors: renderHomepageSponsors,
    renderFooterSponsor: renderFooterSponsor,
    renderTicketCtaSponsor: renderTicketCtaSponsor,
    handleImageError: handleImageError,
    autoInit: autoInit
  };

  global.ViramayakSponsors = ViramayakSponsors;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ViramayakSponsors;
  }
})(typeof window !== 'undefined' ? window : this);
