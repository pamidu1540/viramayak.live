// SPDX-License-Identifier: MPL-2.0
/* VIRAMAYAK'26 - MAIN SCRIPT */


/* HERO VIDEO SPEED */

const video =
    document.getElementById("backgroundVideo");

function applyVideoSpeed() {

    if (video) {
        video.playbackRate = 0.48;
    }

}

if (video) {

    if (video.readyState >= 1) {

        applyVideoSpeed();

    } else {

        video.addEventListener(
            "loadedmetadata",
            applyVideoSpeed
        );

    }

    video.addEventListener(
        "play",
        applyVideoSpeed
    );

}


/* NAVBAR */

const navbar =
    document.querySelector(".navbar");

window.addEventListener(
    "scroll",
    () => {

        if (!navbar) {
            return;
        }

        navbar.classList.toggle(
            "scrolled",
            window.scrollY > 250
        );

    },
    {
        passive: true
    }
);


/* MOBILE MENU */

const menuButton =
    document.getElementById("menuButton");

const mobileMenu =
    document.getElementById("mobileMenu");

const menuClose =
    document.getElementById("menuClose");

const menuBackdrop =
    document.getElementById("menuBackdrop");


function openMenu() {

    mobileMenu?.classList.add("active");

    menuBackdrop?.classList.add("active");

    document.body.style.overflow =
        "hidden";

}


function closeMenu() {

    mobileMenu?.classList.remove("active");

    menuBackdrop?.classList.remove("active");

    document.body.style.overflow =
        "";

}


menuButton?.addEventListener(
    "click",
    openMenu
);

menuClose?.addEventListener(
    "click",
    closeMenu
);

menuBackdrop?.addEventListener(
    "click",
    closeMenu
);


document
    .querySelectorAll(".mobile-menu a")
    .forEach(link => {

        link.addEventListener(
            "click",
            closeMenu
        );

    });


/* COUNTDOWN TIMER */

const eventDate =
    new Date(
        "November 20, 2026 19:00:00"
    ).getTime();


function updateCountdown() {

    const now =
        Date.now();

    const distance =
        eventDate - now;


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
            (
                1000 *
                60 *
                60 *
                24
            )
        );


    const hours =
        Math.floor(
            (
                distance %
                (
                    1000 *
                    60 *
                    60 *
                    24
                )
            ) /
            (
                1000 *
                60 *
                60
            )
        );


    const minutes =
        Math.floor(
            (
                distance %
                (
                    1000 *
                    60 *
                    60
                )
            ) /
            (
                1000 *
                60
            )
        );


    const seconds =
        Math.floor(
            (
                distance %
                (
                    1000 *
                    60
                )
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


/* CINEMATIC CONTENT REVEAL */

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

                        if (
                            entry.isIntersecting
                        ) {

                            entry.target
                                .classList
                                .add("show");


                            revealObserver
                                .unobserve(
                                    entry.target
                                );

                        }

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


/* INFINITE GALLERY CAROUSEL */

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


/* GALLERY SCROLL TO CARD */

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


/* GALLERY ACTIVE CARD */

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


/* GALLERY MOVE */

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


/* GALLERY AUTOPLAY */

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


    galleryAutoplay =
        setInterval(
            () => {

                moveGallery(1);

            },
            4500
        );

}


/* BUILD INFINITE GALLERY */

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


        window.addEventListener(
            "load",
            () => {

                updateGalleryActive();


                scrollGalleryCard(
                    activeGalleryIndex,
                    false
                );


                startGalleryAutoplay();

            }
        );

    }

}


/* GALLERY BUTTONS */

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


/* GALLERY PAUSE */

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

        startGalleryAutoplay();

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

        startGalleryAutoplay();

    },
    {
        passive: true
    }
);


/* CINEMATIC SECTION SCROLL */

const scrollSections = [

    "hero",

    "countdown",

    "about",

    "artists",

    "gallery",

    "programme",

    "contact"

]
.map(
    id =>
        document.getElementById(id)
)
.filter(Boolean);


/*
   IMPORTANT:

   activeSectionIndex eka
   snap wena section eka remember karanawa.

   Wheel event ekaka hama welawema
   current section geometry eken
   aye calculate karanne naha.
*/

let activeSectionIndex = 0;


let sectionScrollLocked =
    false;


let scrollAnimationFrame =
    null;


/* WHEEL / TOUCHPAD STATE */

let wheelAmount = 0;

let wheelDirection = 0;

let wheelResetTimer = null;


/*
   One physical wheel / touchpad
   gesture eken section dekak
   skip wena eka nawaththanawa.
*/

let snapGestureLocked =
    false;

let snapGestureTimer =
    null;


/*
   Sith Paura athule
   native-scroll gesture state.
*/

let programmeGestureActive =
    false;

let programmeGestureTimer =
    null;


/* NAVBAR HEIGHT */

function getNavbarHeight() {

    return navbar
        ? navbar.offsetHeight
        : 0;

}


/* TRUE DOCUMENT POSITION */

function getAbsoluteTop(element) {

    let top = 0;

    let current =
        element;


    /*
       offsetTop chain eka use karanawa.

       Hero position:sticky unath
       original document position eka
       meken ganna puluwan.
    */

    while (current) {

        top +=
            current.offsetTop;


        current =
            current.offsetParent;

    }


    return top;

}


/* INITIAL SECTION */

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


/* SECTION TARGET */

function getSectionTarget(
    section,
    direction = 1
) {

    /*
       HOME always top.
    */

    if (
        section.id === "hero"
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


    /* SITH PAWURA */

    if (
        section.id === "programme"
    ) {

        let targetY;


        if (direction > 0) {

            /*
               Gallery -> Sith Paura

               section eke TOP eka
               mulin pennanawa.
            */

            targetY =
                sectionTop -
                navbarHeight;

        } else {

            /*
               Contact -> Sith Paura

               section eke BOTTOM eka
               mulin pennanawa.
            */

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


    /* NORMAL SHORT SECTIONS */

    const availableHeight =

        window.innerHeight

        - navbarHeight;


    let targetY =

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


/* SMOOTH CINEMATIC SCROLL */

function smoothScrollTo(
    targetY,
    duration = 800
) {

    /*
       Existing animation ekak
       thiyenawanam stop karanawa.
    */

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


    /*
       Already correct position.
    */

    if (
        Math.abs(distance) < 1
    ) {

        window.scrollTo(
            0,
            targetY
        );


        sectionScrollLocked =
            false;


        return;

    }


    const startTime =
        performance.now();


    function easeInOutCubic(t) {

        return t < 0.5

            ? 4 * t * t * t

            : 1 -

                Math.pow(
                    -2 * t + 2,
                    3
                ) / 2;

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

            easeInOutCubic(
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

            /*
               Final exact position.
            */

            window.scrollTo(
                0,
                targetY
            );


            sectionScrollLocked =
                false;


            scrollAnimationFrame =
                null;

        }

    }


    sectionScrollLocked =
        true;


    scrollAnimationFrame =

        requestAnimationFrame(
            animate
        );

}


/* GO TO SECTION */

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
       IMPORTANT FIX:

       New current section eka
       methanadi permanently
       remember karanawa.

       Me value eka wheel event
       hama ekakama recalculate
       karanne naha.
    */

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


/* NORMALIZE MOUSE / TOUCHPAD DELTA */

function normalizeWheelDelta(
    event
) {

    let delta =
        event.deltaY;


    /*
       Some mouse wheels:
       delta = lines
    */

    if (
        event.deltaMode === 1
    ) {

        delta *= 16;

    }


    /*
       Page mode
    */

    else if (
        event.deltaMode === 2
    ) {

        delta *=
            window.innerHeight;

    }


    return delta;

}


/* RESET WHEEL AMOUNT */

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


/* SNAP GESTURE LOCK */

function scheduleSnapGestureUnlock() {

    clearTimeout(
        snapGestureTimer
    );


    snapGestureTimer =
        setTimeout(
            () => {

                /*
                   Animation eka thama
                   run wenawanam
                   thawa poddak wait.
                */

                if (
                    sectionScrollLocked
                ) {

                    scheduleSnapGestureUnlock();

                    return;

                }


                /*
                   Animation finish +
                   touchpad momentum quiet.
                */

                snapGestureLocked =
                    false;


                wheelAmount = 0;

                wheelDirection = 0;

            },
            180
        );

}


/* SITH PAWURA GESTURE */

function markProgrammeGestureActive() {

    programmeGestureActive =
        true;


    clearTimeout(
        programmeGestureTimer
    );


    programmeGestureTimer =
        setTimeout(
            () => {

                programmeGestureActive =
                    false;

            },
            180
        );

}


/* SITH PAWURA SCROLL STATE */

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


    /* SCROLL DOWN */

    if (
        direction > 0
    ) {

        const remaining =

            sectionBottom

            - viewportBottom;


        /*
           Already at bottom.
        */

        if (
            remaining <= tolerance
        ) {

            return "boundary";

        }


        /*
           Current wheel event eken
           section eka pass wela
           Contact athulata yanna yanawa.
        */

        if (
            remaining <=
            amount + tolerance
        ) {

            return "clamp";

        }


        /*
           Still inside Sith Paura.
        */

        return "native";

    }


    /* SCROLL UP */

    const remaining =

        viewportTop

        - sectionTop;


    /*
       Already at top.
    */

    if (
        remaining <= tolerance
    ) {

        return "boundary";

    }


    /*
       Current wheel event eken
       Gallery athulata cross wenna yanawa.
    */

    if (
        remaining <=
        amount + tolerance
    ) {

        return "clamp";

    }


    return "native";

}


/* CLAMP SITH PAWURA TO TOP / BOTTOM */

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

        /*
           Exact bottom.
        */

        window.scrollTo(

            0,

            sectionTop

            + section.offsetHeight

            - window.innerHeight

        );

    } else {

        /*
           Exact top.
        */

        window.scrollTo(

            0,

            sectionTop

            - navbarHeight

        );

    }

}


/* DESKTOP MOUSE WHEEL / TOUCHPAD */

window.addEventListener(

    "wheel",

    event => {

        /* HORIZONTAL TRACKPAD */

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


        /*
           Very tiny touchpad noise.
        */

        if (
            Math.abs(delta) < 0.5
        ) {

            return;

        }


        const direction =

            delta > 0
                ? 1
                : -1;


        /* SAME PHYSICAL GESTURE LOCKED */

        if (
            snapGestureLocked
        ) {

            event.preventDefault();


            /*
               Residual touchpad events
               enawanam quiet timer
               aye restart karanawa.
            */

            scheduleSnapGestureUnlock();


            return;

        }


        /* CINEMATIC ANIMATION RUNNING */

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

           Wheel event hama ekakama
           getCurrentSectionIndex()
           call karanne naha.

           goToSection() set karapu
           activeSectionIndex eka use karanawa.
        */

        const currentSection =

            scrollSections[
                activeSectionIndex
            ];


        if (!currentSection) {

            activeSectionIndex = 0;

            return;

        }


        /* SITH PAWURA NORMAL INTERNAL SCROLL */

        if (
            currentSection.id ===
            "programme"
        ) {

            const state =

                getProgrammeScrollState(

                    currentSection,

                    direction,

                    delta

                );


            /* NORMAL NATIVE SCROLL */

            if (
                state === "native"
            ) {

                /*
                   preventDefault() naha.

                   Browser ekama
                   normal scroll karanawa.
                */


                markProgrammeGestureActive();


                wheelAmount = 0;

                wheelDirection = 0;


                return;

            }


            /* REACHING TOP/BOTTOM */

            if (
                state === "clamp"
            ) {

                event.preventDefault();


                /*
                   Exact boundary ekata
                   stop karanawa.
                */

                clampProgrammeToBoundary(

                    currentSection,

                    direction

                );


                /*
                   Same momentum gesture eken
                   immediately next section
                   snap wenna epa.
                */

                markProgrammeGestureActive();


                wheelAmount = 0;

                wheelDirection = 0;


                return;

            }


            /* AT BOUNDARY BUT SAME GESTURE */

            if (
                programmeGestureActive
            ) {

                event.preventDefault();


                /*
                   Touchpad momentum
                   thama continue wenawa.
                */

                markProgrammeGestureActive();


                return;

            }

        }


        /* SHORT SECTION OR FRESH SITH PAWURA BOUNDARY GESTURE */

        event.preventDefault();


        /*
           Scroll direction change unoth
           previous accumulated value remove.
        */

        if (
            direction !==
            wheelDirection
        ) {

            wheelAmount = 0;


            wheelDirection =
                direction;

        }


        /*
           Touchpad small events accumulate.
        */

        wheelAmount +=
            Math.abs(delta);


        resetWheelAmountLater();


        /*
           Mouse wheel:
           usually 100 / 120.

           Touchpad:
           small values accumulate.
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


        /*
           No section above HOME
           or below CONTACT.
        */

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


        /*
           Old Sith Paura gesture
           completely reset.
        */

        programmeGestureActive =
            false;


        clearTimeout(
            programmeGestureTimer
        );


        /*
           This physical wheel /
           touchpad gesture can only
           trigger ONE section.
        */

        snapGestureLocked =
            true;


        scheduleSnapGestureUnlock();


        /*
           GO TO NEXT / PREVIOUS
        */

        goToSection(

            targetIndex,

            direction

        );

    },

    {
        passive: false
    }

);


/* INITIAL SECTION STATE */

activeSectionIndex =
    getInitialSectionIndex();


window.addEventListener(
    "load",
    () => {

        activeSectionIndex =
            getInitialSectionIndex();

    }
);


/* MOBILE TOUCH / SWIPE */

let touchStartY = 0;

let touchStartX = 0;

let touchCurrentY = 0;

let touchCurrentX = 0;

let ignoreSectionSwipe =
    false;


/* TOUCH START */

window.addEventListener(

    "touchstart",

    event => {

        const touch =
            event.touches[0];


        touchStartY =
            touch.clientY;


        touchStartX =
            touch.clientX;


        touchCurrentY =
            touch.clientY;


        touchCurrentX =
            touch.clientX;


        ignoreSectionSwipe =

            Boolean(

                event.target.closest(
                    ".mobile-menu"
                )

            );

    },

    {
        passive: true
    }

);


/* TOUCH MOVE */

window.addEventListener(

    "touchmove",

    event => {

        if (
            ignoreSectionSwipe
        ) {

            return;

        }


        const touch =
            event.touches[0];


        touchCurrentY =
            touch.clientY;


        touchCurrentX =
            touch.clientX;


        const deltaY =

            touchStartY

            - touchCurrentY;


        const deltaX =

            touchStartX

            - touchCurrentX;


        /*
           Vertical swipe
        */

        if (

            Math.abs(deltaY)

            >

            Math.abs(deltaX)

        ) {

            event.preventDefault();

        }

    },

    {
        passive: false
    }

);


/* TOUCH END */

window.addEventListener(

    "touchend",

    () => {

        if (

            ignoreSectionSwipe ||

            sectionScrollLocked

        ) {

            ignoreSectionSwipe =
                false;


            return;

        }


        const deltaY =

            touchStartY

            - touchCurrentY;


        const deltaX =

            touchStartX

            - touchCurrentX;


        /*
           Horizontal swipe ignore.
        */

        if (

            Math.abs(deltaX)

            >=

            Math.abs(deltaY)

        ) {

            return;

        }


        const swipeThreshold =
            45;


        if (

            Math.abs(deltaY)

            <

            swipeThreshold

        ) {

            return;

        }


        const direction =

            deltaY > 0
                ? 1
                : -1;


        const targetIndex =

            Math.max(

                0,

                Math.min(

                    activeSectionIndex
                    + direction,

                    scrollSections.length
                    - 1

                )

            );


        goToSection(

            targetIndex,

            direction

        );

    },

    {
        passive: true
    }

);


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


                    /*
                       Navbar click kalama
                       requested section eka
                       direct set karanawa.
                    */

                    activeSectionIndex =
                        index;


                    /*
                       Navbar eken
                       Sith Paura click kalama
                       section TOP eka pennanawa.
                    */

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
                   Load extra images
                   only on first SEE MORE.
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

            }

        );

}