// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK'26 - 3D Interactive Flipbook Application Engine
 * Multi-device responsive controller, gesture handling, zoom/pan & particle effects
 */

(function () {
  'use strict';

  // --- Configuration & Page Metadata ---
  const BOOK_CONFIG = {
    totalPages: 30,
    aspectRatio: 1235 / 1754, // ~0.7041
    spreadRatio: (1235 * 2) / 1754, // ~1.4082
    pageTitles: [
      "Front Cover: VIRAMAYAK'26",
      "Page 2",
      "Page 3",
      "Page 4",
      "Page 5",
      "Page 6",
      "Page 7",
      "Page 8",
      "Page 9",
      "Page 10",
      "Page 11",
      "Page 12",
      "Page 13",
      "Page 14",
      "Page 15",
      "Page 16",
      "Page 17",
      "Page 18",
      "Page 19",
      "Page 20",
      "Page 21",
      "Page 22",
      "Page 23",
      "Page 24",
      "Page 25",
      "Page 26",
      "Page 27",
      "Page 28",
      "Page 29",
      "Back Cover: VIRAMAYAK'26"
    ]
  };

  // --- State ---
  let pageFlip = null;
  let currentPage = 0;
  let isPortrait = false;

  // Zoom & Pan State
  let zoomLevel = 1.0;
  const MIN_ZOOM = 1.0;
  const MAX_ZOOM = 3.0;
  let panX = 0;
  let panY = 0;
  let isPanning = false;
  let startPanX = 0;
  let startPanY = 0;
  let initialPinchDistance = null;
  let initialPinchZoom = 1.0;
  let lastTapTime = 0;
  let isResettingBook = false;

  // DOM Elements Cache
  const elements = {};

  // --- Initialize Application ---
  window.addEventListener('DOMContentLoaded', () => {
    cacheDOMElements();
    initParticleCanvas();
    initFlipbook();
    setupEventListeners();
    setupGestureHandlers();
    renderThumbnailGrid();
    updateUIState();
  });

  function cacheDOMElements() {
    elements.viewport        = document.getElementById('app-viewport');
    elements.stageContainer  = document.getElementById('stage-container');
    elements.zoomWrapper     = document.getElementById('zoom-wrapper');
    elements.bookContainer   = document.getElementById('flipbook-container');
    elements.book            = document.getElementById('viramayak-book');

    elements.pageBadge          = document.getElementById('page-badge');
    elements.pageIndicatorText  = document.getElementById('page-indicator-text');
    elements.zoomIndicator      = document.getElementById('zoom-indicator');

    elements.zoomInBtn      = document.getElementById('btn-zoom-in');
    elements.zoomOutBtn     = document.getElementById('btn-zoom-out');
    elements.headerDownloadBtn = document.getElementById('btn-header-download');
    elements.shareBtn       = document.getElementById('btn-share');
    elements.thumbnailsBtn  = document.getElementById('btn-thumbnails');
    elements.infoBtn        = document.getElementById('btn-info');
    elements.downloadPdfBtn = document.getElementById('btn-download-pdf');

    // Modals
    elements.thumbnailsModal = document.getElementById('modal-thumbnails');
    elements.infoModal       = document.getElementById('modal-info');
    elements.toastContainer  = document.getElementById('toast-container');
  }

  // --- Dynamic Layout & Responsive Sizing Engine ---
  function computeDimensions() {
    const windowW = window.innerWidth;
    const windowH = window.innerHeight;

    // Responsive Breakpoint Logic:
    // >= 1024px : Desktop  → Dual-page spread
    //  768-1023 : Tablet   → Dual in landscape, Single in portrait
    //   < 768px : Mobile   → Single-page portrait
    if (windowW >= 1024) {
      isPortrait = false;
    } else if (windowW >= 768) {
      isPortrait = windowW < windowH;
    } else {
      isPortrait = true;
    }

    // Available screen space (subtract header, toolbar dock, and margins)
    const headerH  = elements.viewport.querySelector('.top-header')?.offsetHeight  || 60;
    // Bottom dock is hidden — use 0 so the book fills the freed vertical space
    const dockH    = 0;
    const paddingX = windowW < 768 ? 20 : 60;
    const paddingY = windowW < 768 ? 16 : 30;

    const availW = Math.max(260, windowW - paddingX);
    const availH = Math.max(340, windowH - headerH - dockH - paddingY);

    let singlePageW, pageH;

    if (!isPortrait) {
      // Dual-page booklet spread – target ratio is spreadRatio (~1.4025)
      if (availW / availH > BOOK_CONFIG.spreadRatio) {
        pageH       = availH;
        singlePageW = Math.round((pageH * BOOK_CONFIG.spreadRatio) / 2);
      } else {
        singlePageW = Math.round(availW / 2);
        pageH       = Math.round(singlePageW / BOOK_CONFIG.aspectRatio);
      }
    } else {
      // Single-page mobile view – target ratio is aspectRatio (~0.70125)
      if (availW / availH > BOOK_CONFIG.aspectRatio) {
        pageH       = availH;
        singlePageW = Math.round(pageH * BOOK_CONFIG.aspectRatio);
      } else {
        singlePageW = availW;
        pageH       = Math.round(singlePageW / BOOK_CONFIG.aspectRatio);
      }
    }

    // Safety constraints
    singlePageW = Math.max(200, Math.min(singlePageW, 1100));
    pageH       = Math.max(285, Math.min(pageH, 1600));

    return { width: singlePageW, height: pageH, isPortrait };
  }

  function initFlipbook() {
    const dims = computeDimensions();

    if (pageFlip) {
      try {
        pageFlip.destroy();
      } catch (e) {
        console.warn('Destroy error:', e);
      }
      pageFlip = null;
    }

    // Restore book element after PageFlip destroy
    if (!elements.book.isConnected) {
      elements.bookContainer.appendChild(elements.book);
    }

    // Rebuild page HTML inside the book container — dynamically generate all 22 pages
    let pagesHTML = '';
    for (let i = 1; i <= BOOK_CONFIG.totalPages; i++) {
      const num = i.toString().padStart(2, '0');
      const alt = BOOK_CONFIG.pageTitles[i - 1];
      const loading = i <= 4 ? 'eager' : 'lazy';

      if (i === 1) {
        // First page (front cover) — hard binding
        pagesHTML += `<div class="page" data-density="hard">
          <img src="/assets/beta-20261129/souvenir/assets/images/page-${num}.jpg" alt="${alt}" loading="${loading}" draggable="false" />
        </div>\n`;
      } else if (i === BOOK_CONFIG.totalPages) {
        // Last page (back cover) — hard binding
        pagesHTML += `<div class="page" data-density="hard">
          <img src="/assets/beta-20261129/souvenir/assets/images/page-${num}.jpg" alt="${alt}" loading="${loading}" draggable="false" />
        </div>\n`;
      } else if (i % 2 === 0) {
        // Even pages — left side
        pagesHTML += `<div class="page --left">
          <img src="/assets/beta-20261129/souvenir/assets/images/page-${num}.jpg" alt="${alt}" loading="${loading}" draggable="false" />
        </div>\n`;
      } else {
        // Odd pages — right side
        pagesHTML += `<div class="page --right">
          <img src="/assets/beta-20261129/souvenir/assets/images/page-${num}.jpg" alt="${alt}" loading="${loading}" draggable="false" />
        </div>\n`;
      }
    }
    elements.book.innerHTML = pagesHTML;

    // Instantiate StPageFlip
    try {
      const StClass = window.St ? window.St.PageFlip : (window.PageFlip || null);
      if (!StClass) throw new Error('PageFlip library not loaded');

      pageFlip = new StClass(elements.book, {
        width:    dims.width,
        height:   dims.height,
        size:     'fixed',
        minWidth:  200,
        maxWidth:  1200,
        minHeight: 285,
        maxHeight: 1600,
        drawShadow:         true,
        flippingTime:       750,
        usePortrait:        dims.isPortrait,
        startPage:          currentPage,
        startZIndex:        5,
        autoSize:           true,
        maxShadowOpacity:   0.65,
        showCover:          !dims.isPortrait,
        // ---- Mobile page-flip fixes ----
        mobileScrollSupport: true,   // must be true so touch swipes reach PageFlip
        swipeDistance:       10,     // lower threshold → short swipes register on mobile
        clickEventForward:  true,
        useMouseEvents:     true,
        showPageCorners:    true,
        disableFlipByClick: false
      });

      pageFlip.loadFromHTML(elements.book.querySelectorAll('.page'));

      // Event listeners
      pageFlip.on('flip', (e) => {
        currentPage = e.data;
        onPageChanged();
      });

      pageFlip.on('changeOrientation', (e) => {
        isPortrait = (e.data === 'portrait');
        updateUIState();
      });

      pageFlip.on('init', () => {
        updateUIState();
      });

    } catch (err) {
      console.error('Failed to initialize flipbook:', err);
      showToast('Error initializing 3D flipbook engine.');
    }

    resetZoom();
  }

  // Debounced window resize
  let resizeTimeout = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(() => {
      initFlipbook();
    }, 250);
  });

  // Orientation change on mobile
  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      initFlipbook();
    }, 250);
  });

  // --- Navigation Controls ---
  function flipPrev() {
    if (!pageFlip) return;
    if (zoomLevel > 1) resetZoom();
    pageFlip.flipPrev();
  }

  function flipNext() {
    if (!pageFlip) return;
    if (zoomLevel > 1) resetZoom();
    pageFlip.flipNext();
  }

  function turnToPage(index) {
    if (!pageFlip) return;
    if (zoomLevel > 1) resetZoom();
    const target = Math.max(0, Math.min(index, BOOK_CONFIG.totalPages - 1));
    pageFlip.turnToPage(target);
  }

  function onPageChanged() {
    updateUIState();
  }

  function updateUIState() {
    const pageNum = currentPage + 1;
    const total   = BOOK_CONFIG.totalPages;

    // Page indicator text
    if (!isPortrait && currentPage > 0 && currentPage < total - 1) {
      const leftPage  = currentPage;
      const rightPage = Math.min(currentPage + 1, total - 1);
      elements.pageIndicatorText.textContent =
        `Pages ${leftPage + 1}-${rightPage + 1} of ${total}`;
    } else {
      elements.pageIndicatorText.textContent = `Page ${pageNum} of ${total}`;
    }

    // Highlight active thumbnail
    document.querySelectorAll('.thumbnail-card').forEach((card, idx) => {
      card.classList.toggle('active', idx === currentPage);
    });
  }

  // --- Zoom, Pan & Pinch-to-Zoom Engine ---
  function setZoom(level, centerX, centerY) {
    const prevZoom = zoomLevel;
    zoomLevel = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, level));

    if (zoomLevel === 1.0) {
      panX = 0;
      panY = 0;
    } else if (centerX !== undefined && centerY !== undefined) {
      const scaleDelta = zoomLevel / prevZoom;
      panX = centerX - scaleDelta * (centerX - panX);
      panY = centerY - scaleDelta * (centerY - panY);
    }

    applyTransform();
    updateZoomUI();
  }

  function applyTransform() {
    if (zoomLevel === 1.0) {
      elements.zoomWrapper.style.transform = `scale(1) translate(0px, 0px)`;
      elements.zoomWrapper.style.cursor    = 'default';
    } else {
      elements.zoomWrapper.style.transform =
        `scale(${zoomLevel}) translate(${panX / zoomLevel}px, ${panY / zoomLevel}px)`;
      elements.zoomWrapper.style.cursor = isPanning ? 'grabbing' : 'grab';
    }
  }

  function resetZoom() {
    zoomLevel = 1.0;
    panX = 0;
    panY = 0;
    applyTransform();
    updateZoomUI();
  }

  function updateZoomUI() {
    if (elements.zoomIndicator) elements.zoomIndicator.textContent = `${Math.round(zoomLevel * 100)}%`;
    if (elements.zoomInBtn)  elements.zoomInBtn.disabled  = zoomLevel >= MAX_ZOOM;
    if (elements.zoomOutBtn) elements.zoomOutBtn.disabled = zoomLevel <= MIN_ZOOM;
  }

  // --- Gesture Handlers (Zoom / Pan / Pinch / Double-tap) ---
  function setupGestureHandlers() {
    const stage = elements.stageContainer;

    // Double-click to zoom (desktop)
    stage.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (zoomLevel > 1.0) {
        resetZoom();
      } else {
        const rect = stage.getBoundingClientRect();
        const tapX = e.clientX - rect.left - rect.width  / 2;
        const tapY = e.clientY - rect.top  - rect.height / 2;
        setZoom(2.0, -tapX * 0.5, -tapY * 0.5);
      }
    });

    // Mouse pan when zoomed
    stage.addEventListener('mousedown', (e) => {
      if (zoomLevel > 1.0 && e.button === 0) {
        isPanning = true;
        startPanX = e.clientX - panX;
        startPanY = e.clientY - panY;
        elements.zoomWrapper.style.cursor = 'grabbing';
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (isPanning && zoomLevel > 1.0) {
        panX = e.clientX - startPanX;
        panY = e.clientY - startPanY;
        const maxPanX = (elements.stageContainer.clientWidth  * (zoomLevel - 1)) / 2;
        const maxPanY = (elements.stageContainer.clientHeight * (zoomLevel - 1)) / 2;
        panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
        panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
        applyTransform();
      }
    });

    window.addEventListener('mouseup', () => {
      if (isPanning) {
        isPanning = false;
        applyTransform();
      }
    });

    // Touch: Pinch-to-zoom & Double-tap
    //
    // KEY MOBILE FIX:
    //   • At zoomLevel === 1 (normal view), do NOT call preventDefault()
    //     on single-finger touches so StPageFlip can receive the swipe
    //     and flip the page.
    //   • Only intercept single-touch moves when already zoomed in
    //     (isPanning && zoomLevel > 1).
    //   • Two-finger pinch always intercepted (always overrides scroll).
    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        // Pinch start — always intercept so the browser doesn't zoom the page
        e.preventDefault();
        initialPinchDistance = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        initialPinchZoom = zoomLevel;

      } else if (e.touches.length === 1) {
        // Double-tap detection
        const now = Date.now();
        if (now - lastTapTime < 320) {
          e.preventDefault(); // double-tap → zoom toggle, suppress browser zoom
          if (zoomLevel > 1.0) {
            resetZoom();
          } else {
            const rect = stage.getBoundingClientRect();
            const tapX = e.touches[0].clientX - rect.left - rect.width  / 2;
            const tapY = e.touches[0].clientY - rect.top  - rect.height / 2;
            setZoom(2.0, -tapX * 0.5, -tapY * 0.5);
          }
        }
        lastTapTime = now;

        // Start pan only when already zoomed in;
        // at zoom 1× leave the event alone so PageFlip gets the swipe.
        if (zoomLevel > 1.0) {
          isPanning = true;
          startPanX = e.touches[0].clientX - panX;
          startPanY = e.touches[0].clientY - panY;
        }
      }
    }, { passive: false });

    stage.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && initialPinchDistance) {
        // Pinch-zoom — always intercept
        e.preventDefault();
        const currentDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        setZoom(initialPinchZoom * (currentDist / initialPinchDistance));

      } else if (e.touches.length === 1 && isPanning && zoomLevel > 1.0) {
        // Pan while zoomed — intercept so the page doesn't flip underneath
        e.preventDefault();
        panX = e.touches[0].clientX - startPanX;
        panY = e.touches[0].clientY - startPanY;
        const maxPanX = (elements.stageContainer.clientWidth  * (zoomLevel - 1)) / 2;
        const maxPanY = (elements.stageContainer.clientHeight * (zoomLevel - 1)) / 2;
        panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
        panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
        applyTransform();
        // At zoomLevel === 1 we do NOT call preventDefault here,
        // so StPageFlip receives the swipe and handles page turning.
      }
    }, { passive: false });

    stage.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) initialPinchDistance = null;
      if (e.touches.length === 0) isPanning = false;
    });

    // Ctrl+Wheel zoom (trackpad pinch or mouse wheel)
    stage.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const delta  = e.deltaY > 0 ? -0.2 : 0.2;
        const rect   = stage.getBoundingClientRect();
        const cursorX = e.clientX - rect.left - rect.width  / 2;
        const cursorY = e.clientY - rect.top  - rect.height / 2;
        setZoom(zoomLevel + delta, -cursorX * 0.2, -cursorY * 0.2);
      }
    }, { passive: false });
  }

  // --- Fullscreen Toggle ---
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen()
        .catch(err => console.warn('Fullscreen request failed:', err));
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }

  // --- Thumbnails Grid ---
  function renderThumbnailGrid() {
    const grid = document.getElementById('thumbnail-grid');
    if (!grid) return;

    grid.innerHTML = '';
    for (let i = 0; i < BOOK_CONFIG.totalPages; i++) {
      const pageNum     = i + 1;
      const formattedNum = pageNum.toString().padStart(2, '0');
      const card = document.createElement('div');
      card.className = `thumbnail-card ${i === currentPage ? 'active' : ''}`;
      card.innerHTML = `
        <div class="thumbnail-img-wrap">
          <img src="/assets/beta-20261129/souvenir/assets/images/page-${formattedNum}.jpg"
               alt="${BOOK_CONFIG.pageTitles[i]}" loading="lazy" />
        </div>
        <div class="thumbnail-info">
          <span class="thumbnail-page-num">P. ${pageNum}</span>
          <span class="thumbnail-title" title="${BOOK_CONFIG.pageTitles[i]}">
            ${BOOK_CONFIG.pageTitles[i]}
          </span>
        </div>
      `;
      card.addEventListener('click', () => {
        turnToPage(i);
        closeModal(elements.thumbnailsModal);
      });
      grid.appendChild(card);
    }
  }

  // --- Share & PDF Download ---
  function handleShare() {
    if (navigator.share) {
      navigator.share({
        title: "VIRAMAYAK'26 - 3D Interactive Flipbook",
        text:  "Experience the official Viramayak'26 concert souvenir & digital booklet by the Students' Union, Faculty of Engineering, University of Sri Jayewardenepura.",
        url:   window.location.href
      }).catch(() => {});
    } else {
      navigator.clipboard.writeText(window.location.href)
        .then(()  => showToast('Link copied to clipboard', 2000, 'copy'))
        .catch(() => showToast('Unable to copy link', 2000, 'info'));
    }
  }

  function downloadPDF() {
    const link = document.createElement('a');
    link.href     = 'assets/pdf/VIRAMAYAK-26-Souvenir-Booklet.pdf';
    link.download = 'VIRAMAYAK-26-Souvenir-Booklet.pdf';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Downloading Souvenir Booklet', 2200, 'download');
  }

  // --- Modals ---
  function openModal(modal) {
    if (!modal) return;
    modal.classList.add('open');
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove('open');
  }

  // --- Toast Notifications ---
  function showToast(message, duration = 2200, type = 'info') {
    if (!elements.toastContainer) return;

    // Clear any active toasts to keep UI clean and compact
    elements.toastContainer.innerHTML = '';

    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;

    let iconHtml = '';
    if (type === 'download') {
      iconHtml = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
        </svg>
      `;
    } else if (type === 'copy' || type === 'success') {
      iconHtml = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M5 13l4 4L19 7" />
        </svg>
      `;
    } else {
      iconHtml = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      `;
    }

    toast.innerHTML = `
      <span class="toast-glow-dot"></span>
      ${iconHtml}
      <span class="toast-text">${message}</span>
    `;
    elements.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.animation = 'toastOut 0.28s cubic-bezier(0.4, 0, 0.2, 1) forwards';
      setTimeout(() => { toast.parentNode?.removeChild(toast); }, 280);
    }, duration);
  }

  // --- Event Listeners ---
  function setupEventListeners() {

    // Page badge → open thumbnails (may be null if bottom bar hidden)
    if (elements.pageBadge) elements.pageBadge.addEventListener('click', () => openModal(elements.thumbnailsModal));

    // Zoom controls (may be null if bottom bar hidden)
    if (elements.zoomInBtn)  elements.zoomInBtn.addEventListener('click',  () => setZoom(zoomLevel + 0.3));
    if (elements.zoomOutBtn) elements.zoomOutBtn.addEventListener('click', () => setZoom(zoomLevel - 0.3));
    if (elements.zoomIndicator) elements.zoomIndicator.addEventListener('click', resetZoom);

    // Share & Download
    if (elements.shareBtn) elements.shareBtn.addEventListener('click', handleShare);
    if (elements.downloadPdfBtn) elements.downloadPdfBtn.addEventListener('click', downloadPDF);
    if (elements.headerDownloadBtn) elements.headerDownloadBtn.addEventListener('click', downloadPDF);

    // Modal triggers
    elements.thumbnailsBtn.addEventListener('click', () => openModal(elements.thumbnailsModal));
    elements.infoBtn.addEventListener('click',       () => openModal(elements.infoModal));

    // Modal close buttons
    document.querySelectorAll('.modal-close-btn').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.closest('.modal-overlay')));
    });

    // Close modal on backdrop click
    document.querySelectorAll('.modal-overlay').forEach(modal => {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal(modal);
      });
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft'  || e.key === 'PageUp') {
        flipPrev();
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        flipNext();
      } else if (e.key === 'Home') {
        turnToPage(0);
      } else if (e.key === 'End') {
        turnToPage(BOOK_CONFIG.totalPages - 1);
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.open').forEach(closeModal);
        resetZoom();
      }
    });

    // Close souvenir → return to main website (iframe messaging)
    const closeBtn = document.getElementById('btn-close-souvenir');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (window.parent !== window) {
          window.parent.postMessage(
            { type: 'VIRAMAYAK_CLOSE_SOUVENIR' },
            window.location.origin
          );
        } else {
          // Fallback when opened directly in browser
          window.location.href = '../';
        }
      });
    }
  }

  // --- Reset flipbook to cover (called by parent site via postMessage) ---
  function resetSouvenirToCover() {
    // Close any open modals
    document.querySelectorAll('.modal-overlay.open').forEach(closeModal);

    resetZoom();

    // Jump to page 1
    currentPage = 0;
    if (pageFlip) {
      isResettingBook = true;
      try {
        pageFlip.turnToPage(0);
      } finally {
        isResettingBook = false;
      }
    }

    updateUIState();
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    if (event.source !== window.parent) return;
    if (event.data?.type === 'VIRAMAYAK_RESET_SOUVENIR') {
      resetSouvenirToCover();
    }
  });

  // --- Glowing Concert Star Particles ---
  function initParticleCanvas() {
    const canvas = document.getElementById('particle-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const particleCount = window.innerWidth < 768 ? 35 : 70;
    const particles     = [];

    function resizeCanvas() {
      canvas.width  = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    class Particle {
      constructor() { this.reset(true); }

      reset(init = false) {
        this.x          = Math.random() * canvas.width;
        this.y          = init ? Math.random() * canvas.height : canvas.height + 20;
        this.size       = Math.random() * 2.5 + 0.8;
        this.speedY     = -(Math.random() * 0.45 + 0.15);
        this.speedX     = (Math.random() - 0.5) * 0.3;
        this.alpha      = Math.random() * 0.6 + 0.2;
        this.pulseSpeed = Math.random() * 0.02 + 0.005;
        this.hue        = Math.random() > 0.4 ? 42 : 275; // Gold or Violet
      }

      update() {
        this.y     += this.speedY;
        this.x     += this.speedX;
        this.alpha += Math.sin(Date.now() * this.pulseSpeed) * 0.005;
        if (this.y < -20 || this.x < -20 || this.x > canvas.width + 20) this.reset();
      }

      draw() {
        ctx.save();
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        if (this.hue === 42) {
          ctx.fillStyle  = `rgba(251, 191, 36, ${Math.max(0, this.alpha)})`;
          ctx.shadowColor = 'rgba(245, 158, 11, 0.7)';
        } else {
          ctx.fillStyle  = `rgba(199, 125, 255, ${Math.max(0, this.alpha)})`;
          ctx.shadowColor = 'rgba(157, 78, 221, 0.7)';
        }
        ctx.shadowBlur = this.size * 4;
        ctx.fill();
        ctx.restore();
      }
    }

    for (let i = 0; i < particleCount; i++) particles.push(new Particle());

    (function animate() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles.forEach(p => { p.update(); p.draw(); });
      requestAnimationFrame(animate);
    })();
  }

})();
