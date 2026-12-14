// SPDX-License-Identifier: MPL-2.0
import { ViramayakAudioManager } from "./souvenir-audio";

/**
 * VIRAMAYAK'26 - 3D Interactive Flipbook Application Engine
 * Multi-device responsive controller, gesture handling, zoom/pan & particle effects
 */

interface PageFlip {
  destroy(): void;
  loadFromHTML(pages: NodeListOf<Element>): void;
  on(event: "flip", listener: (event: { data: number }) => void): void;
  on(event: "changeOrientation", listener: (event: { data: string }) => void): void;
  on(event: "init", listener: () => void): void;
  flipPrev(): void;
  flipNext(): void;
  turnToPage(index: number): void;
}

type PageFlipConstructor = new (element: HTMLElement, options: Record<string, number | string | boolean>) => PageFlip;

(function () {
  'use strict';

  // --- Configuration & Page Metadata ---
  const BOOK_CONFIG = {
    totalPages: 8,
    aspectRatio: 1230 / 1754, // ~0.70125
    spreadRatio: (1230 * 2) / 1754, // ~1.4025
    pageTitles: [
      "Front Cover: VIRAMAYAK'26",
      "Message: Windhula Gammanpila",
      "Message: Daham T. Adikari",
      "Message: Chamod Jayasinghe",
      "Sith Paura Initiative",
      "Artistic Melody Parchment",
      "Symphony & Memories",
      "Back Cover: Faculty of Engineering"
    ]
  };

  // --- State ---
  let pageFlip: PageFlip | null = null;
  let audioManager: ViramayakAudioManager | null = null;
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
  function requiredElement<T extends HTMLElement = HTMLElement>(id: string): T {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing souvenir element: ${id}`);
    return element as T;
  }

  const elements = {
    viewport: requiredElement('app-viewport'),
    stageContainer: requiredElement('stage-container'),
    zoomWrapper: requiredElement('zoom-wrapper'),
    bookContainer: requiredElement('flipbook-container'),
    book: requiredElement('viramayak-book'),
    pageBadge: requiredElement('page-badge'),
    pageIndicatorText: requiredElement('page-indicator-text'),
    zoomIndicator: requiredElement('zoom-indicator'),
    zoomInBtn: requiredElement<HTMLButtonElement>('btn-zoom-in'),
    zoomOutBtn: requiredElement<HTMLButtonElement>('btn-zoom-out'),
    soundBtn: requiredElement('btn-sound'),
    ambienceBtn: requiredElement('btn-ambience'),
    shareBtn: requiredElement('btn-share'),
    thumbnailsBtn: requiredElement('btn-thumbnails'),
    infoBtn: requiredElement('btn-info'),
    downloadPdfBtn: requiredElement('btn-download-pdf'),
    thumbnailsModal: requiredElement('modal-thumbnails'),
    infoModal: requiredElement('modal-info'),
    toastContainer: requiredElement('toast-container'),
  };

  // --- Initialize Application ---
  window.addEventListener('DOMContentLoaded', () => {
    initAudioManager();
    initParticleCanvas();
    initFlipbook();
    setupEventListeners();
    setupGestureHandlers();
    renderThumbnailGrid();
    updateUIState();
  });



  function initAudioManager() {
    audioManager = new ViramayakAudioManager();
    updateSoundButtons();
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
    const headerH  = elements.viewport.querySelector<HTMLElement>('.top-header')?.offsetHeight  || 60;
    const dockH    = elements.viewport.querySelector<HTMLElement>('.control-dock-wrapper')?.offsetHeight || 80;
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

    // Rebuild page HTML inside the book container
    elements.book.innerHTML = `
      <div class="page" data-density="hard">
        <img src="assets/images/page-01.jpg" alt="VIRAMAYAK'26 Cover" loading="eager" draggable="false" />
      </div>
      <div class="page --left">
        <img src="assets/images/page-02.jpg" alt="Windhula Gammanpila's Message" loading="eager" draggable="false" />
      </div>
      <div class="page --right">
        <img src="assets/images/page-03.jpg" alt="Daham T. Adikari's Message" loading="eager" draggable="false" />
      </div>
      <div class="page --left">
        <img src="assets/images/page-04.jpg" alt="Chamod Jayasinghe's Message" loading="eager" draggable="false" />
      </div>
      <div class="page --right">
        <img src="assets/images/page-05.jpg" alt="Sith Paura Initiative" loading="eager" draggable="false" />
      </div>
      <div class="page --left">
        <img src="assets/images/page-06.jpg" alt="University of Sri Jayewardenepura Parchment" loading="eager" draggable="false" />
      </div>
      <div class="page --right">
        <img src="assets/images/page-07.jpg" alt="Symphony and Rhythm" loading="eager" draggable="false" />
      </div>
      <div class="page" data-density="hard">
        <img src="assets/images/page-08.jpg" alt="Faculty of Engineering Back Cover" loading="eager" draggable="false" />
      </div>
    `;

    // Instantiate StPageFlip
    try {
      const vendor = window as Window & { St?: { PageFlip: PageFlipConstructor }; PageFlip?: PageFlipConstructor };
      const StClass = vendor.St?.PageFlip ?? vendor.PageFlip;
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
        if (audioManager && !isResettingBook) {
          audioManager.playPageTurn();
        }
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
  function setZoom(level: number, centerX?: number, centerY?: number) {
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
    elements.zoomIndicator.textContent = `${Math.round(zoomLevel * 100)}%`;
    elements.zoomInBtn.disabled  = zoomLevel >= MAX_ZOOM;
    elements.zoomOutBtn.disabled = zoomLevel <= MIN_ZOOM;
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

  // --- Sound & Ambience Controls ---
  function toggleSound() {
    if (!audioManager) return;
    const isEnabled = audioManager.toggleSound();
    updateSoundButtons();
    showToast(isEnabled ? 'Sound effects enabled' : 'Sound effects muted');
  }

  function toggleAmbience() {
    if (!audioManager) return;
    const isPlaying = audioManager.toggleAmbience();
    elements.ambienceBtn.classList.toggle('active', isPlaying);
    showToast(isPlaying ? 'Concert hall ambience playing' : 'Concert ambience stopped');
  }

  function updateSoundButtons() {
    if (!audioManager) return;
    const isMuted = !audioManager.soundEnabled;
    elements.soundBtn.classList.toggle('active', audioManager.soundEnabled);

    const icon = elements.soundBtn.querySelector('svg');
    if (icon) {
      icon.innerHTML = isMuted
        ? `<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
           <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />`
        : `<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />`;
    }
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
          <img src="assets/images/page-${formattedNum}.jpg"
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
        .then(()  => showToast('Link copied to clipboard!'))
        .catch(() => showToast('Unable to copy link.'));
    }
  }

  function downloadPDF() {
    const link = document.createElement('a');
    link.href     = 'assets/pdf/viramayak-2026-e-souvenir.pdf';
    link.download = 'viramayak-2026-e-souvenir.pdf';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Downloading VIRAMAYAK'26 Souvenir PDF...");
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
  function showToast(message, duration = 2400) {
    if (!elements.toastContainer) return;

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `
      <svg class="w-4 h-4 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
              d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
      <span>${message}</span>
    `;
    elements.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.animation = 'toastOut 0.3s forwards';
      setTimeout(() => { toast.parentNode?.removeChild(toast); }, 300);
    }, duration);
  }

  // --- Event Listeners ---
  function setupEventListeners() {

    // Page badge → open thumbnails
    elements.pageBadge.addEventListener('click', () => openModal(elements.thumbnailsModal));

    // Zoom controls
    elements.zoomInBtn.addEventListener('click',  () => setZoom(zoomLevel + 0.3));
    elements.zoomOutBtn.addEventListener('click', () => setZoom(zoomLevel - 0.3));
    elements.zoomIndicator.addEventListener('click', resetZoom);

    // Audio / share / download
    elements.soundBtn.addEventListener('click',       toggleSound);
    elements.ambienceBtn.addEventListener('click',    toggleAmbience);
    elements.shareBtn.addEventListener('click',       handleShare);
    elements.downloadPdfBtn.addEventListener('click', downloadPDF);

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

    // Silent jump to page 1 (suppress page-turn sound)
    currentPage = 0;
    if (pageFlip) {
      isResettingBook = true;
      try {
        pageFlip.turnToPage(0);
      } finally {
        isResettingBook = false;
      }
    }

    // Stop ambience if playing
    if (audioManager && audioManager.ambienceEnabled) {
      audioManager.toggleAmbience();
      elements.ambienceBtn.classList.remove('active');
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
    const canvas = document.querySelector<HTMLCanvasElement>('#' + 'particle-canvas');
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
      x: number;
      y: number;
      size: number;
      speedY: number;
      speedX: number;
      alpha: number;
      pulseSpeed: number;
      hue: number;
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
