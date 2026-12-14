// SPDX-License-Identifier: MPL-2.0
(() => {

    const openBtn =
        document.getElementById('open-souvenir-btn');

    const overlay =
        document.getElementById('souvenir-overlay');

    const frame =
        document.getElementById('souvenir-frame');

    if (!openBtn || !overlay || !frame) return;

    let loaded = false;
    let closeTimer = null;

    // Must match the CSS close transition of .souvenir-overlay (650ms) + small buffer
    const CLOSE_MS = 700;

    // OPEN SOUVENIR
    function openSouvenir() {

        // If the user re-opens while it is still fading out
        clearTimeout(closeTimer);

        overlay.classList.add('is-mounted');   // display:block
        overlay.setAttribute('aria-hidden', 'false');

        // Load only once
        if (!loaded) {
            frame.src = frame.dataset.src;
            loaded = true;
        }

        // Force a reflow so the fade-in actually animates
        void overlay.offsetWidth;

        overlay.classList.add('is-open');      // starts the fade/zoom-in
                document.documentElement.classList.add('souvenir-open');
    }

    // CLOSE SOUVENIR
    function closeSouvenir() {

        overlay.classList.remove('is-open');   // starts the fade/zoom-out
        overlay.setAttribute('aria-hidden', 'true');

        clearTimeout(closeTimer);

        closeTimer = setTimeout(() => {

            // Fully faded out: send the flipbook back to page 1,
            // then hide the overlay (display:none)
            try {
                frame.contentWindow?.postMessage(
                    { type: 'VIRAMAYAK_RESET_SOUVENIR' },
                    window.location.origin
                );
            } catch (err) {}

            overlay.classList.remove('is-mounted');
                        document.documentElement.classList.remove('souvenir-open');

        }, CLOSE_MS);

        // Keep iframe loaded.
        // Do not clear its src.

        openBtn.focus({ preventScroll: true });
    }

    openBtn.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openSouvenir();
    });

    // Receive close request from souvenir iframe
    window.addEventListener('message', (event) => {

        if (event.origin !== window.location.origin) return;

        if (event.source !== frame.contentWindow) return;

        if (
            event.data?.type ===
            'VIRAMAYAK_CLOSE_SOUVENIR'
        ) {
            closeSouvenir();
        }

    });

})();
