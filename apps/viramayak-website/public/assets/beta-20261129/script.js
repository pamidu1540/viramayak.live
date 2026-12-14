// SPDX-License-Identifier: MPL-2.0
/* VIRAMAYAK'26 — INITIAL LOAD / RELOAD HOME RESET

   - Browser scroll restoration is disabled.
   - A refresh from Gallery / About / any lower section starts
     from HOME on both desktop and mobile.
   - Back/forward bfcache navigation is not forcibly disturbed. */

if ("scrollRestoration" in history) {
    history.scrollRestoration = "manual";
}

const pageNavigationEntry =
    performance.getEntriesByType("navigation")[0];

const isReloadNavigation =
    pageNavigationEntry?.type === "reload";

if (
    isReloadNavigation &&
    window.location.hash
) {
    history.replaceState(
        null,
        document.title,
        window.location.pathname +
        window.location.search
    );
}

function forceInitialHomePosition() {

    window.scrollTo({
        top: 0,
        left: 0,
        behavior: "auto"
    });

    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
}

/*
   Run once immediately. Browsers may try to restore a previous
   scroll position later, so load/pageshow handlers below also
   enforce HOME when appropriate.
*/
forceInitialHomePosition();


/* CINEMATIC PRELOADER
   Desktop + Mobile */

const sitePreloader =
    document.getElementById(
        "sitePreloader"
    );

const PRELOADER_MINIMUM_MS = 2000;
const PRELOADER_FALLBACK_MS = 4500;

const preloaderStartedAt =
    performance.now();

let preloaderFinished = false;


function finishSitePreloader() {

    if (preloaderFinished) {
        return;
    }

    preloaderFinished = true;

    const elapsed =
        performance.now() -
        preloaderStartedAt;

    const remaining =
        Math.max(
            0,
            PRELOADER_MINIMUM_MS - elapsed
        );

    setTimeout(
        () => {

            /*
               Make HOME the final position immediately before
               the loading layer disappears.
            */
            forceInitialHomePosition();

            sitePreloader
                ?.classList
                .add("is-hidden");

            document.body
                .classList
                .remove("site-loading");

            /*
               Remove the invisible overlay after its fade-out.
            */
            setTimeout(
                () => {
                    sitePreloader?.remove();
                },
                850
            );
        },
        remaining
    );
}


window.addEventListener(
    "load",
    finishSitePreloader,
    {
        once: true
    }
);


/*
   Safety fallback:
   never leave the visitor trapped behind the loader if an
   external font/media request takes unusually long.
*/
setTimeout(
    finishSitePreloader,
    PRELOADER_FALLBACK_MS
);


const video = document.getElementById("backgroundVideo");

function applyVideoSpeed() {
    if (video) video.playbackRate = 0.48;
}

if (video) {
    if (video.readyState >= 1) applyVideoSpeed();
    else video.addEventListener("loadedmetadata", applyVideoSpeed);

    video.addEventListener("play", applyVideoSpeed);
}

const heroSection = document.getElementById("hero");

let heroVideoFrame = null;

function updateHeroVideo() {

    if (!video || !heroSection) {
        return;
    }

    const hidePoint =
        heroSection.offsetHeight * 0.85;

    const hideVideo =
        window.scrollY >= hidePoint;

    heroSection.classList.toggle(
        "hero-video-hidden",
        hideVideo
    );

    if (hideVideo) {

        if (!video.paused) {
            video.pause();
        }

    } else {

        if (video.paused) {
            video.play().catch(() => {});
        }
    }
}

window.addEventListener(
    "scroll",
    () => {

        if (heroVideoFrame) {
            return;
        }

        heroVideoFrame =
            requestAnimationFrame(() => {

                heroVideoFrame = null;
                updateHeroVideo();

            });
    },
    { passive: true }
);

window.addEventListener(
    "resize",
    updateHeroVideo
);

updateHeroVideo();

const navbar = document.querySelector(".navbar");

/* Avoid rewriting the navbar classes on every high-frequency touchpad /
   mobile scroll event. This only needs a DOM update on threshold crossing. */
let navbarScrolledState = null;

function updateNavbarScrolledState() {
    const nextState = window.scrollY > 250;
    if (nextState === navbarScrolledState) return;
    navbarScrolledState = nextState;
    navbar?.classList.toggle("scrolled", nextState);
}

window.addEventListener(
    "scroll",
    updateNavbarScrolledState,
    { passive: true }
);

updateNavbarScrolledState();

const menuButton = document.getElementById("menuButton");
const mobileMenu = document.getElementById("mobileMenu");
const menuClose = document.getElementById("menuClose");
const menuBackdrop = document.getElementById("menuBackdrop");

function openMenu() {
    mobileMenu?.classList.add("active");
    menuBackdrop?.classList.add("active");
    document.body.style.overflow = "hidden";
}

function closeMenu() {
    mobileMenu?.classList.remove("active");
    menuBackdrop?.classList.remove("active");
    document.body.style.overflow = "";
}

menuButton?.addEventListener("click", openMenu);
menuClose?.addEventListener("click", closeMenu);
menuBackdrop?.addEventListener("click", closeMenu);

document.querySelectorAll(".mobile-menu a").forEach(link => {
    link.addEventListener("click", closeMenu);
});

const eventDate =
    new Date(
        "November 20, 2026 19:00:00"
    ).getTime();

function updateCountdown() {

    const daysEl =
        document.getElementById("days");

    const hoursEl =
        document.getElementById("hours");

    const minutesEl =
        document.getElementById("minutes");

    const secondsEl =
        document.getElementById("seconds");

    if (
        !daysEl ||
        !hoursEl ||
        !minutesEl ||
        !secondsEl
    ) {
        return;
    }

    const distance =
        eventDate - Date.now();

    if (distance <= 0) {

        daysEl.textContent = "00";
        hoursEl.textContent = "00";
        minutesEl.textContent = "00";
        secondsEl.textContent = "00";

        return;
    }

    const days =
        Math.floor(
            distance /
            (1000 * 60 * 60 * 24)
        );

    const hours =
        Math.floor(
            (
                distance %
                (1000 * 60 * 60 * 24)
            ) /
            (1000 * 60 * 60)
        );

    const minutes =
        Math.floor(
            (
                distance %
                (1000 * 60 * 60)
            ) /
            (1000 * 60)
        );

    const seconds =
        Math.floor(
            (
                distance %
                (1000 * 60)
            ) /
            1000
        );

    daysEl.textContent =
        String(days)
            .padStart(2, "0");

    hoursEl.textContent =
        String(hours)
            .padStart(2, "0");

    minutesEl.textContent =
        String(minutes)
            .padStart(2, "0");

    secondsEl.textContent =
        String(seconds)
            .padStart(2, "0");
}

updateCountdown();

setInterval(
    updateCountdown,
    1000
);

const revealLayer =
    document.querySelector(
        ".reveal-layer"
    );

if (revealLayer) {

    const revealObserver =
        new IntersectionObserver(

            entries => {

                entries.forEach(
                    entry => {

                        if (!entry.isIntersecting) {
                            return;
                        }

                        entry.target
                            .classList
                            .add("show");

                        revealObserver
                            .unobserve(
                                entry.target
                            );
                    }
                );
            },

            {
                threshold: 0.01
            }
        );

    revealObserver.observe(
        revealLayer
    );
}


/* GALLERY */

const galleryTrack =
    document.getElementById(
        "galleryTrack"
    );

const galleryPrev =
    document.getElementById(
        "galleryPrev"
    );

const galleryNext =
    document.getElementById(
        "galleryNext"
    );

let galleryAutoplay = null;

let galleryCards = [];

let galleryCount = 0;

let activeGalleryIndex = 0;

let galleryEntranceAutoplayTimer = null;


function scrollGalleryCard(
    index,
    smooth = true
) {

    if (!galleryTrack) {
        return;
    }

    const card =
        galleryCards[index];

    if (!card) {
        return;
    }

    const targetLeft =

        card.offsetLeft

        - galleryTrack.clientWidth / 2

        + card.offsetWidth / 2;

    if (smooth) {

        galleryTrack.scrollTo({

            left: targetLeft,

            behavior: "smooth"

        });

    } else {

        galleryTrack.scrollLeft =
            targetLeft;
    }
}


function updateGalleryActive() {

    galleryCards.forEach(
        (card, index) => {

            card.classList.toggle(

                "is-active",

                index ===
                activeGalleryIndex
            );
        }
    );
}


function moveGallery(direction) {

    if (
        !galleryTrack ||
        galleryCount === 0
    ) {
        return;
    }

    activeGalleryIndex +=
        direction;

    updateGalleryActive();

    scrollGalleryCard(
        activeGalleryIndex,
        true
    );

    setTimeout(

        () => {

            let resetNeeded =
                false;

            if (
                activeGalleryIndex >=
                galleryCount * 2
            ) {

                activeGalleryIndex =
                    galleryCount;

                resetNeeded =
                    true;
            }

            else if (
                activeGalleryIndex <
                galleryCount
            ) {

                activeGalleryIndex =
                    galleryCount * 2 - 1;

                resetNeeded =
                    true;
            }

            if (!resetNeeded) {
                return;
            }

            galleryCards.forEach(
                card => {

                    card.classList.add(
                        "no-transition"
                    );
                }
            );

            scrollGalleryCard(
                activeGalleryIndex,
                false
            );

            updateGalleryActive();

            galleryTrack.offsetHeight;

            requestAnimationFrame(
                () => {

                    galleryCards.forEach(
                        card => {

                            card.classList.remove(
                                "no-transition"
                            );
                        }
                    );
                }
            );
        },

        750
    );
}


function startGalleryAutoplay() {

    clearInterval(
        galleryAutoplay
    );

    if (
        !galleryTrack ||
        galleryCount === 0
    ) {
        return;
    }

    const galleryDelay =
        window.matchMedia(
            "(max-width: 900px)"
        ).matches
            ? 2500
            : 2500;

    galleryAutoplay =
        setInterval(
            () => {

                moveGallery(1);
            },
            galleryDelay
        );
}


if (galleryTrack) {

    const originalCards = [

        ...galleryTrack
            .querySelectorAll(
                ".gallery-card"
            )
    ];

    galleryCount =
        originalCards.length;

    if (galleryCount > 0) {

        const firstCopies =
            originalCards.map(
                card =>
                    card.cloneNode(true)
            );

        const lastCopies =
            originalCards.map(
                card =>
                    card.cloneNode(true)
            );

        firstCopies
            .reverse()
            .forEach(
                card => {

                    galleryTrack.prepend(
                        card
                    );
                }
            );

        lastCopies.forEach(
            card => {

                galleryTrack.append(
                    card
                );
            }
        );

        galleryCards = [

            ...galleryTrack
                .querySelectorAll(
                    ".gallery-card"
                )
        ];

        activeGalleryIndex =
            galleryCount;
    }
}


galleryNext?.addEventListener(
    "click",
    () => {

        moveGallery(1);

        startGalleryAutoplay();
    }
);


galleryPrev?.addEventListener(
    "click",
    () => {

        moveGallery(-1);

        startGalleryAutoplay();
    }
);


galleryTrack?.addEventListener(
    "mouseenter",
    () => {

        clearInterval(
            galleryAutoplay
        );
    }
);


galleryTrack?.addEventListener(
    "mouseleave",
    () => {

        if (
            scrollSections[
                activeSectionIndex
            ]?.id === "gallery"
        ) {

            startGalleryAutoplay();
        }
    }
);


galleryTrack?.addEventListener(

    "touchstart",

    () => {

        clearInterval(
            galleryAutoplay
        );
    },

    {
        passive: true
    }
);


galleryTrack?.addEventListener(

    "touchend",

    () => {

        if (
            scrollSections[
                activeSectionIndex
            ]?.id === "gallery"
        ) {

            startGalleryAutoplay();
        }
    },

    {
        passive: true
    }
);


/* SECTION ORDER */

const scrollSections = [

    "hero",

    "countdown",

    "about",

    "artists",

    "gallery",

    "programme",

    "sponsors",

    "contact"
]
.map(
    id =>
        document.getElementById(id)
)
.filter(Boolean);


const countdownSection =
    document.getElementById(
        "countdown"
    );

/* DESKTOP NAV ACTIVE SECTION */

const desktopNavLinks = [
    ...document.querySelectorAll(
        '.nav-links a[href^="#"]'
    )
];


function updateDesktopNavHighlight() {

    /*
       Mobile nav highlight danata
       apply karanne naha.
    */

    if (
        window.matchMedia(
            "(max-width: 900px)"
        ).matches
    ) {

        desktopNavLinks.forEach(
            link => {

                link.classList.remove(
                    "nav-active"
                );

                link.removeAttribute(
                    "aria-current"
                );
            }
        );

        return;
    }


    const currentSection =
        scrollSections[
            activeSectionIndex
        ];


    if (!currentSection) {
        return;
    }


    /*
       Countdown walata separate navbar
       link ekak naha.

       E nisa Hero + Countdown
       dekedi HOME highlight wenawa.
    */

    const activeId =

        currentSection.id ===
        "countdown"

            ? "hero"

            : currentSection.id;


    desktopNavLinks.forEach(
        link => {

            const isActive =

                link.getAttribute(
                    "href"
                )

                ===

                `#${activeId}`;


            link.classList.toggle(
                "nav-active",
                isActive
            );


            if (isActive) {

                link.setAttribute(
                    "aria-current",
                    "page"
                );

            } else {

                link.removeAttribute(
                    "aria-current"
                );
            }
        }
    );
}


let activeSectionIndex = 0;

/* The Sponsors heading gets one short desktop reveal pause only once. */
let sponsorFirstEntranceSeen = false;
let sponsorFirstEntranceHoldUntil = 0;

let sectionScrollLocked =
    false;

let scrollAnimationFrame =
    null;


let wheelAmount = 0;

let wheelDirection = 0;

let wheelResetTimer =
    null;


let snapGestureLocked =
    false;

let snapGestureTimer =
    null;


/*
   Sith Pawura touchpad boundary latch.

   When native scrolling reaches the top/bottom edge, the current
   touchpad gesture is allowed to finish without triggering a snap.
   After a short idle gap, the next fresh outward gesture can snap
   to Gallery / Contact.
*/
let programmeBoundarySide =
    null;

let programmeBoundaryReady =
    false;

let programmeBoundaryTimer =
    null;

const PROGRAMME_TOUCHPAD_IDLE_MS =
    170;


/* CINEMATIC SECTION ANIMATIONS */

const cinematicAnimatedSections = [

    "about",

    "artists",

    "gallery",

    "programme",

    "sponsors",

    "contact"
];


function resetCinematicSectionStates() {
    /*
       Intentionally empty.

       Reveal class remove karanne naha.
       E nisa section eken pita yanakota
       reverse animation ekak play wenne naha.

       Animation eka section ekata first time
       enter weddi witharai play wenne.
    */
}


function prepareGalleryEntrance() {

    if (
        !galleryTrack ||
        galleryCards.length === 0
    ) {
        return;
    }

    galleryCards.forEach(
        (card, index) => {

            card.classList.remove(

                "gallery-enter-left",

                "gallery-enter-center",

                "gallery-enter-right"
            );

            if (
                index <
                activeGalleryIndex
            ) {

                card.classList.add(
                    "gallery-enter-left"
                );
            }

            else if (
                index >
                activeGalleryIndex
            ) {

                card.classList.add(
                    "gallery-enter-right"
                );
            }

            else {

                card.classList.add(
                    "gallery-enter-center"
                );
            }
        }
    );
}


function clearGalleryEntranceClasses() {

    if (!galleryTrack) {
        return;
    }

    galleryCards.forEach(
        card => {

            card.classList.remove(

                "gallery-enter-left",

                "gallery-enter-center",

                "gallery-enter-right"
            );
        }
    );
}


function revealActiveSectionAnimation() {

    const currentSection =

        scrollSections[
            activeSectionIndex
        ];

    if (!currentSection) {
        return;
    }

    updateDesktopNavHighlight();

    clearTimeout(
        galleryEntranceAutoplayTimer
    );

    if (
        currentSection.id !==
        "gallery"
    ) {

        clearInterval(
            galleryAutoplay
        );
    }

    resetCinematicSectionStates();

    if (
        currentSection.id ===
        "gallery"
    ) {

        clearInterval(
            galleryAutoplay
        );

        prepareGalleryEntrance();

    } else {

        clearGalleryEntranceClasses();
    }

    /*
       Animation reset karala
       next frame eke reveal karanawa.
    */

    void currentSection.offsetWidth;


    /* COUNTDOWN */

    if (
        currentSection.id ===
        "countdown"
    ) {

        currentSection
            .classList
            .add(
                "countdown-revealed"
            );

        return;
    }


    /* ABOUT / ARTIST / GALLERY /
       SITH PAWURA / SPONSORS / CONTACT */

    if (
        cinematicAnimatedSections
            .includes(
                currentSection.id
            )
    ) {

        currentSection
            .classList
            .add(
                "section-revealed"
            );

        if (
            currentSection.id === "sponsors" &&
            !sponsorFirstEntranceSeen &&
            window.matchMedia("(min-width: 901px)").matches &&
            !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
            sponsorFirstEntranceSeen = true;

            // Give the main Sponsors title time to emerge before native scroll.
            // It is never armed again when the visitor returns to this section.
            sponsorFirstEntranceHoldUntil = performance.now() + 950;
        }
    }


    /*
       Gallery autoplay eka
       entrance animation eka
       settle una passe start wenawa.
    */

    if (
        currentSection.id ===
        "gallery"
    ) {

        galleryEntranceAutoplayTimer =
            setTimeout(

                () => {

                    const stillOnGallery =

                        scrollSections[
                            activeSectionIndex
                        ]?.id ===
                        "gallery";

                    if (!stillOnGallery) {
                        return;
                    }

                    clearGalleryEntranceClasses();

                    startGalleryAutoplay();
                },

                1250
            );
    }
}


/* SCROLL HELPERS */

function getNavbarHeight() {

    return navbar
        ? navbar.offsetHeight
        : 0;
}


function getAbsoluteTop(element) {

    let top = 0;

    let current =
        element;

    while (current) {

        top +=
            current.offsetTop;

        current =
            current.offsetParent;
    }

    return top;
}


function getInitialSectionIndex() {

    if (
        scrollSections.length === 0
    ) {

        return 0;
    }

    let closestIndex = 0;

    let closestDistance =
        Infinity;

    scrollSections.forEach(

        (section, index) => {

            const sectionTop =
                getAbsoluteTop(
                    section
                );

            const distance =
                Math.abs(
                    window.scrollY -
                    sectionTop
                );

            if (
                distance <
                closestDistance
            ) {

                closestDistance =
                    distance;

                closestIndex =
                    index;
            }
        }
    );

    return closestIndex;
}

function getProgrammeTopTarget(section) {

    const navbarHeight =
        getNavbarHeight();


    const gallerySection =
        document.getElementById(
            "gallery"
        );


    const galleryHeading =
        gallerySection
            ?.querySelector(
                ".gallery-heading"
            );


    const programmeHeading =
        section
            ?.querySelector(
                ".sith-paura-heading"
            );


    /*
       Fallback
    */

    if (
        !gallerySection ||
        !galleryHeading ||
        !programmeHeading
    ) {

        return (

            getAbsoluteTop(section)

            - navbarHeight
        );
    }


    /*
       Gallery section eka normal snap
       wenakota target position eka.
    */

    const availableHeight =

        window.innerHeight

        - navbarHeight;


    const galleryTarget =

        getAbsoluteTop(
            gallerySection
        )

        + gallerySection.offsetHeight / 2

        - (

            navbarHeight

            + availableHeight / 2
        );


    /*
       Gallery heading eka snap wela
       screen eke kochchara pahalinda
       thiyenne kiyala hoyanawa.
    */

    const galleryHeadingViewportY =

        getAbsoluteTop(
            galleryHeading
        )

        - galleryTarget;


    /*
       Sith Pawura heading ekath
       exact same screen Y position
       ekata align karanawa.
    */

    let targetY =

        getAbsoluteTop(
            programmeHeading
        )

        - galleryHeadingViewportY;


    const maxScroll =

        Math.max(

            0,

            document
                .documentElement
                .scrollHeight

            - window.innerHeight
        );


    return Math.max(

        0,

        Math.min(
            targetY,
            maxScroll
        )
    );
}


/* SPONSORS FIRST STOP — fit BOTH Gold Partner cards inside the desktop viewport.
   Landing position adapts to short Windows screens without hiding the title. */
function getSponsorsIntroTarget(section) {
    const navbarHeight = getNavbarHeight();
    const sectionTop = getAbsoluteTop(section);
    const normalTop = Math.max(0, sectionTop - navbarHeight);
    const heading = section.querySelector(".sponsors-heading");
    const goldCards = section.querySelector(".sponsor-gold-grid");

    if (!heading || !goldCards) return normalTop;

    // Use the shared grid's bottom so both cards fit, even if logos differ.
    const cardBottom = getAbsoluteTop(goldCards) + goldCards.offsetHeight;
    const bottomMargin = 18;
    const necessaryShift = Math.max(
        0,
        cardBottom - normalTop - (window.innerHeight - bottomMargin)
    );

    // Keep the Sponsors title below the fixed navigation bar.
    const headingTop = getAbsoluteTop(heading);
    const maximumSafeShift = Math.max(
        0,
        headingTop - normalTop - navbarHeight - 16
    );

    return normalTop + Math.min(necessaryShift, maximumSafeShift);
}

function getSectionTarget(
    section,
    direction = 1
) {

    if (
        section.id ===
        "hero"
    ) {

        return 0;
    }

    const navbarHeight =
        getNavbarHeight();

    const sectionTop =
        getAbsoluteTop(
            section
        );

    const maxScroll =
        Math.max(

            0,

            document
                .documentElement
                .scrollHeight

            - window.innerHeight
        );


    /* TALL NATIVE-SCROLL SECTIONS: SITH PAWURA + SPONSORS + CONTACT */

    if (
    section.id === "programme" ||
    section.id === "sponsors" ||
    section.id === "contact"
) {

        let targetY;

        if (
    direction > 0
) {

    targetY = section.id === "sponsors"
        ? getSponsorsIntroTarget(section)
        : getProgrammeTopTarget(section);

        } else {

            targetY =

                sectionTop

                + section.offsetHeight

                - window.innerHeight;
        }

        return Math.max(

            0,

            Math.min(
                targetY,
                maxScroll
            )
        );
    }


    /* NORMAL SECTIONS */

    const availableHeight =

        window.innerHeight

        - navbarHeight;


    const targetY =

        sectionTop

        + section.offsetHeight / 2

        - (

            navbarHeight

            + availableHeight / 2
        );


    return Math.max(

        0,

        Math.min(
            targetY,
            maxScroll
        )
    );
}


/* SMOOTH SCROLL */

function smoothScrollTo(
    targetY,
    duration = 800
) {

    if (
        scrollAnimationFrame
    ) {

        cancelAnimationFrame(
            scrollAnimationFrame
        );

        scrollAnimationFrame =
            null;
    }


    const startY =
        window.scrollY;

    const distance =
        targetY - startY;


    if (
        Math.abs(distance) < 1
    ) {

        window.scrollTo(
            0,
            targetY
        );

        sectionScrollLocked =
            false;

        revealActiveSectionAnimation();

        return;
    }


    const startTime =
        performance.now();


    /* Gentler acceleration/deceleration than cubic. Keep the same 800 ms
       snap duration and exact target positions, including Sith Pawura and
       Sponsors boundaries and the one-time Sponsors reveal hold. */
    function easeInOutSine(t) {

        return (1 - Math.cos(Math.PI * t)) / 2;
    }


    function animate(
        currentTime
    ) {

        const elapsed =

            currentTime -
            startTime;


        const progress =

            Math.min(

                elapsed /
                duration,

                1
            );


        const eased =

            easeInOutSine(
                progress
            );


        window.scrollTo(

            0,

            startY +
            distance * eased
        );


        if (
            progress < 1
        ) {

            scrollAnimationFrame =

                requestAnimationFrame(
                    animate
                );

        } else {

            window.scrollTo(
                0,
                targetY
            );

            sectionScrollLocked =
                false;

            scrollAnimationFrame =
                null;

            /*
               Snap eka completely
               finish una passe
               animation trigger.
            */

            revealActiveSectionAnimation();
        }
    }


    sectionScrollLocked =
        true;


    scrollAnimationFrame =

        requestAnimationFrame(
            animate
        );
}


function goToSection(
    index,
    direction = 1
) {

    if (
        sectionScrollLocked ||

        index < 0 ||

        index >=
        scrollSections.length
    ) {

        return;
    }



    /*
       Any completed snap is a new section context.
       Do not carry an old Sith Pawura touchpad boundary latch
       into the next section.
    */
    resetProgrammeBoundaryLatch();


    activeSectionIndex =
        index;


    const section =
        scrollSections[index];


    const targetY =
        getSectionTarget(
            section,
            direction
        );


    smoothScrollTo(
        targetY,
        800
    );
}


/* WHEEL / TOUCHPAD HELPERS */

function normalizeWheelDelta(event) {

    let delta =
        event.deltaY;

    if (
        event.deltaMode === 1
    ) {

        delta *= 16;

    } else if (
        event.deltaMode === 2
    ) {

        delta *=
            window.innerHeight;
    }

    return delta;
}


function resetWheelAmountLater() {

    clearTimeout(
        wheelResetTimer
    );

    wheelResetTimer =
        setTimeout(

            () => {

                wheelAmount = 0;

                wheelDirection = 0;
            },

            180
        );
}


function scheduleSnapGestureUnlock() {

    clearTimeout(
        snapGestureTimer
    );

    snapGestureTimer =
        setTimeout(

            () => {

                if (
                    sectionScrollLocked
                ) {

                    scheduleSnapGestureUnlock();

                    return;
                }

                snapGestureLocked =
                    false;

                wheelAmount = 0;

                wheelDirection = 0;
            },

            180
        );
}


function resetProgrammeBoundaryLatch() {

    clearTimeout(
        programmeBoundaryTimer
    );

    programmeBoundaryTimer =
        null;

    programmeBoundarySide =
        null;

    programmeBoundaryReady =
        false;
}


function holdProgrammeBoundary(
    side
) {

    programmeBoundarySide =
        side;

    programmeBoundaryReady =
        false;

    clearTimeout(
        programmeBoundaryTimer
    );

    /*
       Touchpad momentum usually sends several small wheel events
       after the finger has stopped moving. Each residual event
       restarts this timer. Only after the stream has been quiet
       for a short moment do we treat the next wheel event as a
       genuinely fresh gesture.
    */
    programmeBoundaryTimer =
        setTimeout(
            () => {

                programmeBoundaryReady =
                    true;

                programmeBoundaryTimer =
                    null;
            },
            PROGRAMME_TOUCHPAD_IDLE_MS
        );
}


function snapOutOfProgramme(
    direction
) {

    const targetIndex =
        activeSectionIndex
        + direction;

    if (
        targetIndex < 0 ||
        targetIndex >=
        scrollSections.length
    ) {

        return;
    }

    resetProgrammeBoundaryLatch();

    wheelAmount = 0;
    wheelDirection = 0;

    snapGestureLocked =
        true;

    scheduleSnapGestureUnlock();

    goToSection(
        targetIndex,
        direction
    );
}


/* SITH PAWURA INTERNAL SCROLL */

function getProgrammeScrollState(
    section,
    direction,
    wheelDelta
) {

    const navbarHeight =
        getNavbarHeight();

    const sectionTop =
        getAbsoluteTop(
            section
        );

    const sectionBottom =

        sectionTop

        + section.offsetHeight;


    const viewportTop =

        window.scrollY

        + navbarHeight;


    const viewportBottom =

        window.scrollY

        + window.innerHeight;


    const amount =

        Math.max(

            1,

            Math.abs(
                wheelDelta
            )
        );


    const tolerance = 3;


    /* DOWN */

    if (
        direction > 0
    ) {

        const remaining =

            sectionBottom

            - viewportBottom;


        if (
            remaining <=
            tolerance
        ) {

            return "boundary";
        }


        if (
            remaining <=
            amount + tolerance
        ) {

            return "clamp";
        }


        return "native";
    }


    /* UP */

    const programmeTopTarget = section.id === "sponsors"
        ? getSponsorsIntroTarget(section)
        : getProgrammeTopTarget(section);


const remaining =

    window.scrollY

    - programmeTopTarget;


    if (
        remaining <=
        tolerance
    ) {

        return "boundary";
    }


    if (
        remaining <=
        amount + tolerance
    ) {

        return "clamp";
    }


    return "native";
}


function clampProgrammeToBoundary(
    section,
    direction
) {

    const navbarHeight =
        getNavbarHeight();


    const sectionTop =
        getAbsoluteTop(
            section
        );


    if (
        direction > 0
    ) {

        window.scrollTo(

            0,

            sectionTop

            + section.offsetHeight

            - window.innerHeight
        );

    } else {

    window.scrollTo(

        0,

        section.id === "sponsors"
            ? getSponsorsIntroTarget(section)
            : getProgrammeTopTarget(section)
    );
}
}


/* DESKTOP WHEEL / TOUCHPAD */

window.addEventListener(

    "wheel",

    event => {

        /* Mobile uses native vertical scrolling. */
        if (
            window.matchMedia(
                "(max-width: 900px)"
            ).matches
        ) {
            return;
        }


        /*
           Horizontal trackpad
           movement ignore.
        */

        if (

            Math.abs(
                event.deltaX
            )

            >

            Math.abs(
                event.deltaY
            )
        ) {

            return;
        }


        const delta =
            normalizeWheelDelta(
                event
            );


        if (
            Math.abs(delta) < 0.5
        ) {

            return;
        }


        const direction =

            delta > 0
                ? 1
                : -1;


        /*
           Same physical gesture
           already triggered a snap.
        */

        if (
            snapGestureLocked
        ) {

            event.preventDefault();

            scheduleSnapGestureUnlock();

            return;
        }


        /*
           Scroll animation running.
        */

        if (
            sectionScrollLocked
        ) {

            event.preventDefault();

            snapGestureLocked =
                true;

            scheduleSnapGestureUnlock();

            return;
        }


        /*
           IMPORTANT:
           activeSectionIndex use karanawa.
           Wheel event ekak hama welawema
           geometry eken section eka
           recalculate karanne naha.
        */

        const currentSection =

            scrollSections[
                activeSectionIndex
            ];


        if (!currentSection) {

            activeSectionIndex = 0;

            return;
        }

        /* First desktop visit: let the Sponsors heading emerge before
           allowing a downward wheel gesture into Platinum content. */
        if (
            currentSection.id === "sponsors" &&
            direction > 0 &&
            performance.now() < sponsorFirstEntranceHoldUntil
        ) {
            event.preventDefault();
            wheelAmount = 0;
            wheelDirection = 0;
            return;
        }


        /* SITH PAWURA */
/* SITH PAWURA
   Native internal scroll +
   reliable boundary snap */

if (
    currentSection.id === "programme" ||
    currentSection.id === "sponsors" ||
    currentSection.id === "contact"
) {

    const state =
        getProgrammeScrollState(
            currentSection,
            direction,
            delta
        );


    const boundarySide =
        direction < 0
            ? "top"
            : "bottom";


    /* ---------------------------------
       Normal native scrolling inside
       Sith Pawura.

       If the user reverses away from a
       previously latched edge, forget
       that old edge state immediately.
    --------------------------------- */

    if (
        state === "native"
    ) {

        resetProgrammeBoundaryLatch();

        wheelAmount = 0;
        wheelDirection = 0;

        return;
    }


    /* ---------------------------------
       This wheel event would cross the
       section edge. Clamp to the exact
       boundary and latch that edge.

       IMPORTANT FOR TOUCHPAD:
       We DO NOT snap on this event. The
       remainder of the same momentum
       gesture must die out first.
    --------------------------------- */

    if (
        state === "clamp"
    ) {

        event.preventDefault();

        clampProgrammeToBoundary(
            currentSection,
            direction
        );

        holdProgrammeBoundary(
            boundarySide
        );

        wheelAmount = 0;
        wheelDirection = 0;

        return;
    }


    /* ---------------------------------
       Already exactly at the boundary.
    --------------------------------- */

    if (
        state === "boundary"
    ) {

        event.preventDefault();


        /*
           Case 1:
           We arrived at this edge through
           native scrolling. Residual events
           from that same touchpad gesture
           are ignored and keep the idle
           timer alive.
        */
        if (
            programmeBoundarySide ===
            boundarySide
        ) {

            if (
                !programmeBoundaryReady
            ) {

                holdProgrammeBoundary(
                    boundarySide
                );

                return;
            }


            /*
               Timer already expired, so this
               is a fresh outward gesture.
               Snap now.
            */
            snapOutOfProgramme(
                direction
            );

            return;
        }


        /*
           Case 2:
           Programme was entered by snapping
           directly to its top/bottom target.
           There was no native-scroll gesture
           to finish, so a reverse outward
           gesture can snap immediately.
        */
        snapOutOfProgramme(
            direction
        );

        return;
    }
}


        event.preventDefault();


        if (
            direction !==
            wheelDirection
        ) {

            wheelAmount = 0;

            wheelDirection =
                direction;
        }


        wheelAmount +=
            Math.abs(delta);


        resetWheelAmountLater();


        /*
           Scroll sensitivity.
           Adu value = more sensitive.
        */

        const snapThreshold =
            18;


        if (
            wheelAmount <
            snapThreshold
        ) {

            return;
        }


        const targetIndex =

            activeSectionIndex

            + direction;


        if (

            targetIndex < 0 ||

            targetIndex >=
            scrollSections.length
        ) {

            wheelAmount = 0;

            wheelDirection = 0;

            return;
        }


        wheelAmount = 0;

        wheelDirection = 0;


        resetProgrammeBoundaryLatch();


        snapGestureLocked =
            true;


        scheduleSnapGestureUnlock();


        goToSection(

            targetIndex,

            direction
        );
    },

    {
        passive: false
    }
);


/* INITIAL SECTION */

activeSectionIndex =
    getInitialSectionIndex();

/* DESKTOP SCROLLBAR DRAG — SECTION SYNC

   Mouse wheel nathuwa browser scrollbar eka drag karath
   correct section eka detect karala reveal / navbar state
   update karanawa. */

let desktopScrollSyncFrame = null;

let lastDesktopSyncedIndex =
    activeSectionIndex;


function syncDesktopSectionFromScroll() {

    /* Mobile uses its own native-scroll system */
    if (
        window.matchMedia(
            "(max-width: 900px)"
        ).matches
    ) {
        return;
    }


    /*
       Our own smooth section snap eka run wenakota
       me sync logic interfere karanna epa.
    */
    if (sectionScrollLocked) {
        return;
    }


    /*
       Screen eke me point eka mona section ekeda
       kiyala balamu.
    */
    const probeY =
        window.scrollY +
        window.innerHeight * 0.45;


    let detectedIndex = 0;


    scrollSections.forEach(
        (section, index) => {

            const sectionTop =
                getAbsoluteTop(section);

            const sectionBottom =
                sectionTop +
                section.offsetHeight;


            if (
                probeY >= sectionTop &&
                probeY < sectionBottom
            ) {

                detectedIndex =
                    index;
            }
        }
    );


    /*
       Same section eka nam aye animation
       function eka call karanna one naha.
    */
    if (
        detectedIndex ===
        lastDesktopSyncedIndex
    ) {

        /* Native scrolling inside a long section can emit dozens of
           events per second. Skip DOM writes when the active link is
           unchanged, but still resync after a programmatic section jump. */
        if (activeSectionIndex !== detectedIndex) {
            activeSectionIndex = detectedIndex;
            updateDesktopNavHighlight();
        }

        return;
    }


    activeSectionIndex =
        detectedIndex;

    lastDesktopSyncedIndex =
        detectedIndex;


    resetProgrammeBoundaryLatch();


    /*
       Existing cinematic animation system ekama
       use karanawa.
    */
    revealActiveSectionAnimation();
}


/* Browser scrollbar drag / keyboard scroll / native scroll */
window.addEventListener(
    "scroll",
    () => {

        if (
            window.matchMedia(
                "(max-width: 900px)"
            ).matches
        ) {
            return;
        }


        if (sectionScrollLocked) {
            return;
        }


        if (desktopScrollSyncFrame) {
            return;
        }


        desktopScrollSyncFrame =
            requestAnimationFrame(
                () => {

                    desktopScrollSyncFrame =
                        null;

                    syncDesktopSectionFromScroll();
                }
            );
    },
    {
        passive: true
    }
);


/* Window size changed nam section position recalculate */
window.addEventListener(
    "resize",
    () => {
        syncDesktopSectionFromScroll();
        updateDesktopNavHighlight();
    }
);


/* Initial safety */
syncDesktopSectionFromScroll();
updateDesktopNavHighlight();


/* MOBILE TOUCH
   Native browser touch scrolling is used.
   No touchstart/touchmove/touchend interception here. */


/* NAVIGATION LINKS */

document
    .querySelectorAll(
        'a[href^="#"]'
    )
    .forEach(
        link => {

            link.addEventListener(

                "click",

                event => {

                    const href =

                        link.getAttribute(
                            "href"
                        );


                    if (
                        !href ||
                        href === "#"
                    ) {

                        return;
                    }


                    const target =

                        document.querySelector(
                            href
                        );


                    if (!target) {

                        return;
                    }


                    const index =

                        scrollSections
                            .indexOf(
                                target
                            );


                    if (
                        index === -1
                    ) {

                        return;
                    }


                    event.preventDefault();


                    if (
                        mobileMenu
                            ?.classList
                            .contains(
                                "active"
                            )
                    ) {

                        closeMenu();
                    }


                    activeSectionIndex =
                        index;


                    smoothScrollTo(

                        getSectionTarget(
                            target,
                            1
                        ),

                        800
                    );
                }
            );
        }
    );


/* SITH PAWURA SEE MORE */

const sithPauraGallery =

    document.getElementById(
        "sithPauraGallery"
    );


const sithPauraToggle =

    document.getElementById(
        "sithPauraToggle"
    );


if (
    sithPauraGallery &&
    sithPauraToggle
) {

    sithPauraToggle
        .addEventListener(

            "click",

            () => {

                const isExpanded =

                    sithPauraGallery
                        .classList
                        .toggle(
                            "expanded"
                        );


                /*
                   Lazy-load
                   extra images.
                */

                if (isExpanded) {

                    const hiddenImages =

                        sithPauraGallery
                            .querySelectorAll(

                                ".sith-paura-extra img[data-src]"
                            );


                    hiddenImages.forEach(
                        img => {

                            img.src =
                                img.dataset.src;


                            img.removeAttribute(
                                "data-src"
                            );
                        }
                    );
                }


                sithPauraToggle
                    .textContent =

                    isExpanded

                        ? "SHOW LESS"

                        : "SEE MORE";


                sithPauraToggle
                    .setAttribute(

                        "aria-expanded",

                        String(
                            isExpanded
                        )
                    );


                /*
                   Extra cards stagger.
                */

                const extraCards = [

                    ...sithPauraGallery
                        .querySelectorAll(
                            ".sith-paura-extra"
                        )
                ];


                extraCards.forEach(

                    (card, index) => {

                        card.classList.remove(
                            "extra-revealed"
                        );


                        card.style.setProperty(

                            "--extra-delay",

                            `${index * 0.10}s`
                        );
                    }
                );


                if (!isExpanded) {

                    return;
                }


                requestAnimationFrame(

                    () => {

                        requestAnimationFrame(

                            () => {

                                extraCards
                                    .forEach(
                                        card => {

                                            card.classList.add(
                                                "extra-revealed"
                                            );
                                        }
                                    );
                            }
                        );
                    }
                );
            }
        );
}


/* INITIAL PAGE LOAD */

window.addEventListener(

    "load",

    () => {

        /*
           Always begin a fresh page load / refresh from HOME.
           Do not inherit the browser's previous scroll position.
        */
        forceInitialHomePosition();

        activeSectionIndex = 0;

        resetProgrammeBoundaryLatch();

        wheelAmount = 0;
        wheelDirection = 0;


        if (
            galleryTrack &&
            galleryCards.length > 0
        ) {

            updateGalleryActive();


            scrollGalleryCard(

                activeGalleryIndex,

                false
            );
        }


        /*
           Gallery autoplay page-load
           ekedi immediately start
           karanne naha.
        */

        clearInterval(
            galleryAutoplay
        );


        /*
           Refresh karaddi current
           section animation state.
        */

        setTimeout(

            () => {

                forceInitialHomePosition();

                activeSectionIndex = 0;

                revealActiveSectionAnimation();
            },

            80
        );
    }
);


/* VIRAMAYAK SPONSOR LINKS + MOVING LOGOS
   2026-11-18
   Edit ONLY the URL values below when partner websites change.
   null means "not verified yet" — no misleading link is shown. */

const sponsorWebsiteUrls = {
    hnb: "https://www.hnb.lk/",
    grandtempered: "https://grandtempered.com/",
    barista: "https://barista.lk/",
    anchor: "https://www.fonterra.com/lk/en.html",  // Anchor: keep existing Fonterra link
    ics: null,                     // Industrial Coding Systems — URL to confirm
    viukon: "https://viukon.com/",
    quantum_tunnel: "https://quantumtunneldesign.com/",

    thilakawardhana: "https://thilakawardhana.com/",
    lara: "https://www.instagram.com/lara__treats/",
    winsor: "https://winsorbrand.com/",
    budmatch: "https://budmatch.site/",
    keells: "https://www.keellssuper.com/",
    iotstore: "https://iotstore.lk/",
    kumarika: "https://hemas.com/brands/kumarika.html",
    pearlbay: "https://www.thepearlbay.com/",
    foster: null,                  // Foster Distributors — no link requested
    kandy: "https://www.kandyselection.lk/",
    eventcomm360: "https://www.facebook.com/p/EventComm360-61575199710417/"
};

document.querySelectorAll("#sponsors .sponsor-site-link").forEach(link => {
    const url = sponsorWebsiteUrls[link.dataset.sponsorKey];

    if (url) {
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        if (!link.hasAttribute("aria-label")) {
            link.setAttribute("aria-label", `Visit ${link.textContent.trim()} website`);
        }
    } else {
        // No href until a verified site has been added above.
        link.removeAttribute("href");
    }
});

// Give clicked partner boxes a short purple glow, including the marquee clone.
document.getElementById("sponsors")?.addEventListener("click", event => {
    const link = event.target.closest?.(".sponsor-site-link[href]");
    if (!link) return;
    link.classList.remove("is-clicked");
    void link.offsetWidth; // Restart the brief highlight on repeated clicks.
    link.classList.add("is-clicked");
    window.setTimeout(() => link.classList.remove("is-clicked"), 850);
});

// Create exactly one duplicate of the original in-kind partner cards.
// Duplicate is visual only for assistive technology, but clickable on screen.
const sponsorMarqueeTrack = document.getElementById("sponsorMarqueeTrack");
const sponsorOriginalGroup = sponsorMarqueeTrack?.querySelector(".sponsor-marquee-group");

if (sponsorMarqueeTrack && sponsorOriginalGroup) {
    const sponsorDuplicateGroup = sponsorOriginalGroup.cloneNode(true);
    sponsorDuplicateGroup.setAttribute("aria-hidden", "true");
    sponsorDuplicateGroup.querySelectorAll("a").forEach(link => {
        link.tabIndex = -1;
    });
    sponsorMarqueeTrack.appendChild(sponsorDuplicateGroup);
}

/* Pause only for a *current* mouse hover or keyboard focus. Previous CSS
   :focus-within stayed active after opening another browser tab; on return
   the animation remained frozen. Reset interaction state on tab/window return. */
const sponsorMarquee = document.querySelector("#sponsors .sponsor-marquee");

if (sponsorMarquee && sponsorMarqueeTrack) {
    let sponsorPointerInside = false;
    let sponsorKeyboardFocus = false;

    const setSponsorMarqueePlayback = () => {
        sponsorMarqueeTrack.style.animationPlayState =
            sponsorPointerInside || sponsorKeyboardFocus ? "paused" : "running";
    };

    sponsorMarquee.addEventListener("pointerenter", event => {
        if (event.pointerType === "mouse") {
            sponsorPointerInside = true;
            setSponsorMarqueePlayback();
        }
    });

    sponsorMarquee.addEventListener("pointerleave", () => {
        sponsorPointerInside = false;
        setSponsorMarqueePlayback();
    });

    sponsorMarquee.addEventListener("focusin", event => {
        sponsorKeyboardFocus = event.target.matches(":focus-visible");
        setSponsorMarqueePlayback();
    });

    sponsorMarquee.addEventListener("focusout", () => {
        sponsorKeyboardFocus = false;
        setSponsorMarqueePlayback();
    });

    const resumeSponsorsAfterReturn = () => {
        sponsorPointerInside = false;
        sponsorKeyboardFocus = false;
        const activeLink = document.activeElement;

        if (activeLink?.closest?.("#sponsors .sponsor-marquee")) {
            activeLink.blur();
        }

        setSponsorMarqueePlayback();
    };

    window.addEventListener("focus", resumeSponsorsAfterReturn);
    window.addEventListener("pageshow", resumeSponsorsAfterReturn);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) resumeSponsorsAfterReturn();
    });
}

/* Same one-time reveal technique used in the other cinematic sections:
   section heading first, then each sponsor block upon entering the viewport. */
const sponsorSection = document.getElementById("sponsors");
const sponsorBlocks = [...document.querySelectorAll("#sponsors .sponsor-block")];

if (sponsorSection) {
    sponsorSection.classList.add("sponsor-reveal-ready");
}

if ("IntersectionObserver" in window) {
    const sponsorBlockObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add("sponsor-in-view");
                sponsorBlockObserver.unobserve(entry.target); // Play once only.
            }
        });
    }, { threshold: 0.01, rootMargin: "0px 0px -12% 0px" });

    sponsorBlocks.forEach(block => sponsorBlockObserver.observe(block));
} else {
    sponsorBlocks.forEach(block => block.classList.add("sponsor-in-view"));
}

// Desktop and mobile: reveal Youth Partner cards when first scrolled into view.
const sponsorYouthCards = document.querySelectorAll("#sponsors .sponsor-youth-card");

if ("IntersectionObserver" in window) {
    const sponsorCardObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add("is-visible");
                sponsorCardObserver.unobserve(entry.target);
            }
        });
    }, { threshold: 0.04, rootMargin: "0px 0px -6% 0px" });

    sponsorYouthCards.forEach(card => sponsorCardObserver.observe(card));
} else {
    sponsorYouthCards.forEach(card => card.classList.add("is-visible"));
}

/* MOBILE CINEMATIC HOME -> COUNTDOWN SNAP

   - HOME -> COUNTDOWN snaps every time
   - Returning to HOME automatically re-arms the snap
   - After COUNTDOWN, normal native scrolling stays untouched */

const mobileNativeQuery =
    window.matchMedia(
        "(max-width: 900px)"
    );

const mobileHeroSection =
    document.getElementById(
        "hero"
    );

let mobileTouchStartY = 0;
let mobileTouchStartX = 0;

let mobileHeroGesture = false;

let mobileHomeSnapTriggered = false;

/*
   true  = next upward HOME gesture may snap
   false = current HOME -> COUNTDOWN snap already used
*/
let mobileHomeSnapArmed = true;

let mobileScrollFrame = null;
let lastMobileSectionIndex = -1;


/* MOBILE SCROLL SAFETY */

function ensureMobilePageCanScroll() {

    if (!mobileNativeQuery.matches) {
        return;
    }

    if (
        !mobileMenu?.classList.contains(
            "active"
        )
    ) {

        document.body.style.overflow = "";
        document.body.style.overflowY = "";
    }
}


/* HOME SNAP ZONE

   24px was too strict on real phones because browser
   address bars / viewport resizing can leave scrollY
   slightly above zero.

   This gives HOME a small responsive detection zone. */

function getMobileHomeSnapZone() {

    return Math.max(

        70,

        Math.min(
            140,
            window.innerHeight * 0.16
        )
    );
}


function isMobileAtHome() {

    return (

        mobileNativeQuery.matches

        &&

        window.scrollY <=
        getMobileHomeSnapZone()
    );
}


/* RE-ARM HOME SNAP

   When user returns from COUNTDOWN to HOME, the next
   fresh upward gesture must be allowed to snap again. */

function rearmMobileHomeSnap() {

    if (
        !mobileNativeQuery.matches ||
        sectionScrollLocked
    ) {
        return;
    }


    if (
        isMobileAtHome()
    ) {

        mobileHomeSnapTriggered =
            false;

        mobileHomeSnapArmed =
            true;
    }
}


/* MOBILE COUNTDOWN INDEX */

function getMobileCountdownIndex() {

    return scrollSections.findIndex(
        section =>
            section.id ===
            "countdown"
    );
}


/* HOME -> COUNTDOWN SNAP */

function snapMobileHomeToCountdown() {

    if (
        !mobileNativeQuery.matches ||
        !mobileHomeSnapArmed ||
        mobileHomeSnapTriggered ||
        sectionScrollLocked
    ) {
        return;
    }


    const countdownIndex =
        getMobileCountdownIndex();


    if (
        countdownIndex === -1
    ) {
        return;
    }


    /*
       Lock this HOME visit.
       It will only re-arm after the user
       returns to HOME again.
    */

    mobileHomeSnapTriggered =
        true;

    mobileHomeSnapArmed =
        false;


    resetProgrammeBoundaryLatch();


    activeSectionIndex =
        countdownIndex;


    const countdownSection =
        scrollSections[
            countdownIndex
        ];


    const targetY =
        getSectionTarget(
            countdownSection,
            1
        );


    /*
       Countdown stays centered.
    */

    smoothScrollTo(
        targetY,
        680
    );
}


/* MOBILE TOUCH START */

window.addEventListener(

    "touchstart",

    event => {

        if (
            !mobileNativeQuery.matches ||
            event.touches.length !== 1
        ) {
            return;
        }


        /*
           If we have returned HOME,
           prepare the snap again.
        */

        rearmMobileHomeSnap();


        const touch =
            event.touches[0];


        mobileTouchStartY =
            touch.clientY;

        mobileTouchStartX =
            touch.clientX;


        const insideMenu =
            Boolean(
                event.target.closest(
                    ".mobile-menu"
                )
            );


        const insideGallery =
            Boolean(
                event.target.closest(
                    ".gallery-track"
                )
            );


        mobileHeroGesture =

            !insideMenu

            &&

            !insideGallery

            &&

            isMobileAtHome()

            &&

            mobileHomeSnapArmed

            &&

            !sectionScrollLocked

            &&

            Boolean(
                mobileHeroSection
            );
    },

    {
        passive: true
    }
);


/* MOBILE TOUCH MOVE */

/* Chrome must wait for a non-passive touchmove listener before scrolling.
   Keeping it on WINDOW made every swipe on every mobile section wait for
   JavaScript, even though only HOME -> COUNTDOWN needs preventDefault().
   Listen on the HOME surface and fixed navbar instead: the original HOME
   snap is preserved, while the rest of the page scrolls natively. */
function handleMobileHomeTouchMove(event) {

        if (
            !mobileNativeQuery.matches ||
            !mobileHeroGesture ||
            event.touches.length !== 1
        ) {
            return;
        }


        const touch =
            event.touches[0];


        const deltaY =

            mobileTouchStartY

            - touch.clientY;


        const deltaX =

            mobileTouchStartX

            - touch.clientX;


        const verticalGesture =

            Math.abs(deltaY)

            >

            Math.abs(deltaX) * 1.05;


        /*
           Upward finger movement from HOME.

           Hold normal scrolling so HOME doesn't
           partially move before cinematic snap.
        */

        if (
            verticalGesture &&
            deltaY > 0
        ) {

            event.preventDefault();


            if (
                deltaY >= 16

                &&

                mobileHomeSnapArmed

                &&

                !mobileHomeSnapTriggered
            ) {

                snapMobileHomeToCountdown();
            }
        }
}

mobileHeroSection?.addEventListener(
    "touchmove",
    handleMobileHomeTouchMove,
    { passive: false }
);

navbar?.addEventListener(
    "touchmove",
    handleMobileHomeTouchMove,
    { passive: false }
);


/* MOBILE TOUCH END */

window.addEventListener(

    "touchend",

    () => {

        mobileHeroGesture =
            false;
    },

    {
        passive: true
    }
);


window.addEventListener(

    "touchcancel",

    () => {

        mobileHeroGesture =
            false;
    },

    {
        passive: true
    }
);


/* MOBILE HOME RE-ARM DURING NATIVE SCROLL

   Important:
   If user scrolls COUNTDOWN -> HOME using the same finger
   gesture, reaching HOME only arms the NEXT fresh gesture.
   It does not instantly snap during the return gesture. */

window.addEventListener(

    "scroll",

    () => {

        if (
            !mobileNativeQuery.matches
        ) {
            return;
        }


        if (
            isMobileAtHome()

            &&

            !sectionScrollLocked
        ) {

            mobileHomeSnapTriggered =
                false;

            mobileHomeSnapArmed =
                true;
        }
    },

    {
        passive: true
    }
);


/* DEVTOOLS / MOBILE-BREAKPOINT WHEEL SUPPORT */

/* Only HOME can trigger the mobile wheel fallback; avoid a second
   page-wide non-passive wheel listener during normal desktop scrolling. */
function handleMobileHomeWheel(event) {

        if (
            !mobileNativeQuery.matches
        ) {
            return;
        }


        rearmMobileHomeSnap();


        if (
            !isMobileAtHome() ||
            !mobileHomeSnapArmed ||
            event.deltaY <= 0 ||
            sectionScrollLocked
        ) {
            return;
        }


        event.preventDefault();


        snapMobileHomeToCountdown();
}

mobileHeroSection?.addEventListener(
    "wheel",
    handleMobileHomeWheel,
    { passive: false }
);

navbar?.addEventListener(
    "wheel",
    handleMobileHomeWheel,
    { passive: false }
);


/* ACTIVE SECTION SYNC DURING NATIVE MOBILE SCROLL */

function updateMobileActiveSection() {

    if (!mobileNativeQuery.matches) {
        return;
    }

    const probeY =
        window.scrollY +
        window.innerHeight * 0.42;

    let currentIndex = 0;

    scrollSections.forEach(
        (section, index) => {

            const sectionTop =
                getAbsoluteTop(section);

            if (probeY >= sectionTop) {
                currentIndex = index;
            }
        }
    );

    activeSectionIndex =
        currentIndex;

    if (
        currentIndex !==
        lastMobileSectionIndex
    ) {

        const currentId =
            scrollSections[
                currentIndex
            ]?.id;

        if (currentId === "gallery") {

            startGalleryAutoplay();

        } else {

            clearInterval(
                galleryAutoplay
            );
        }

        lastMobileSectionIndex =
            currentIndex;
    }
}


window.addEventListener(
    "scroll",
    () => {

        if (!mobileNativeQuery.matches) {
            return;
        }

        if (mobileScrollFrame) {
            return;
        }

        mobileScrollFrame =
            requestAnimationFrame(
                () => {

                    mobileScrollFrame =
                        null;

                    updateMobileActiveSection();
                }
            );
    },
    {
        passive: true
    }
);


/* MOBILE CINEMATIC SECTION SEQUENCE V5

   Same storytelling rhythm as desktop SITH PAWURA:
       1) topic / heading
       2) text / description
       3) image / visual content

   One section-level observer starts the whole sequence together,
   so visual DOM order does not accidentally change the animation
   order on mobile. */

const mobileSequenceSections = [

    ...document.querySelectorAll(
        "#about, #artists, #gallery, #programme, #sponsors, #contact"
    )

];


mobileSequenceSections.forEach(
    section => {

        section.classList.add(
            "mobile-sequence-ready"
        );
    }
);


/*
   Contact social/footer are far below the first Contact viewport.
   Reveal those only when the visitor actually reaches them.
*/

const mobileEmergeElements = [

    ...document.querySelectorAll(
        "#contact .contact-social, #contact .contact-footer"
    )

];


mobileEmergeElements.forEach(
    (element, index) => {

        element.classList.add(
            "mobile-emerge"
        );

        element.style.setProperty(
            "--mobile-emerge-delay",
            `${index * 0.08}s`
        );
    }
);


if (
    "IntersectionObserver" in window
) {

    const mobileSequenceObserver =
        new IntersectionObserver(
            entries => {

                if (
                    !mobileNativeQuery.matches
                ) {
                    return;
                }

                entries.forEach(
                    entry => {

                        if (
                            !entry.isIntersecting
                        ) {
                            return;
                        }

                        entry.target
                            .classList
                            .add(
                                "mobile-sequence-revealed"
                            );

                        if (entry.target.id === "sponsors") {
                            sponsorFirstEntranceSeen = true;
                        }

                        mobileSequenceObserver
                            .unobserve(
                                entry.target
                            );
                    }
                );
            },
            {
                // A 16% section-intersection threshold fails on very tall
                // mobile sections. Trigger when the section starts entering.
                threshold: 0,
                rootMargin:
                    "0px 0px -12% 0px"
            }
        );


    mobileSequenceSections.forEach(
        section => {

            mobileSequenceObserver
                .observe(
                    section
                );
        }
    );


    const mobileEmergeObserver =
        new IntersectionObserver(
            entries => {

                if (
                    !mobileNativeQuery.matches
                ) {
                    return;
                }

                entries.forEach(
                    entry => {

                        if (
                            !entry.isIntersecting
                        ) {
                            return;
                        }

                        entry.target
                            .classList
                            .add(
                                "mobile-in"
                            );

                        mobileEmergeObserver
                            .unobserve(
                                entry.target
                            );
                    }
                );
            },
            {
                threshold: 0.14,
                rootMargin:
                    "0px 0px -7% 0px"
            }
        );


    mobileEmergeElements.forEach(
        element => {

            mobileEmergeObserver
                .observe(
                    element
                );
        }
    );
} else {
    // No IntersectionObserver: never leave mobile sections invisible.
    mobileSequenceSections.forEach(section => {
        section.classList.add("mobile-sequence-revealed");
    });
    mobileEmergeElements.forEach(element => {
        element.classList.add("mobile-in");
    });
}

// Responsive changes and mobile browser bars should never strand visible
// sections in their hidden "ready" state. This does not replay animations.
function revealCurrentlyVisibleMobileSections() {
    if (!mobileNativeQuery.matches) return;

    mobileSequenceSections.forEach(section => {
        const rect = section.getBoundingClientRect();
        if (rect.top < window.innerHeight * 0.90 && rect.bottom > 0) {
            section.classList.add("mobile-sequence-revealed");
            if (section.id === "sponsors") sponsorFirstEntranceSeen = true;
        }
    });

    mobileEmergeElements.forEach(element => {
        const rect = element.getBoundingClientRect();
        if (rect.top < window.innerHeight * 0.90 && rect.bottom > 0) {
            element.classList.add("mobile-in");
        }
    });
}

window.addEventListener("resize", revealCurrentlyVisibleMobileSections, { passive: true });
window.addEventListener("pageshow", revealCurrentlyVisibleMobileSections);


/* INITIAL / PAGE RESTORE SAFETY */

window.addEventListener(
    "load",
    () => {

        if (!mobileNativeQuery.matches) {
            return;
        }

        ensureMobilePageCanScroll();

        updateMobileActiveSection();

        /*
           If the current mobile viewport already contains a section,
           reveal that section's cinematic sequence immediately.
        */

        mobileSequenceSections.forEach(
            section => {

                const rect =
                    section.getBoundingClientRect();

                if (
                    rect.top <
                        window.innerHeight * 0.92 &&
                    rect.bottom > 0
                ) {

                    section.classList.add(
                        "mobile-sequence-revealed"
                    );
                }
            }
        );

        /*
           Late Contact elements keep their own scroll-driven reveal.
        */

        mobileEmergeElements.forEach(
            element => {

                const rect =
                    element
                        .getBoundingClientRect();

                if (
                    rect.top <
                        window.innerHeight * 0.92 &&
                    rect.bottom > 0
                ) {

                    element
                        .classList
                        .add(
                            "mobile-in"
                        );
                }
            }
        );
    }
);


window.addEventListener(
    "pageshow",
    event => {

        ensureMobilePageCanScroll();

        /*
           On an actual browser refresh, enforce HOME again after
           the browser has finished its own page-show restoration.
           For bfcache Back/Forward navigation (event.persisted),
           keep the browser's normal history behavior.
        */
        if (
            isReloadNavigation &&
            !event.persisted
        ) {

            forceInitialHomePosition();

            activeSectionIndex = 0;

            mobileHomeSnapTriggered = false;
            mobileHomeSnapArmed = true;
        }

        if (
            mobileNativeQuery.matches
        ) {

            updateMobileActiveSection();
        }
    }
);


window.addEventListener(
    "resize",
    () => {

        ensureMobilePageCanScroll();
    },
    {
        passive: true
    }
);
