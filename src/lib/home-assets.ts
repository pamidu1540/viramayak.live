// SPDX-License-Identifier: MPL-2.0
import brandMark from '../assets/brand/viramayak-mark.png';
import brandWordmark from '../assets/brand/viramayak-wordmark.png';
import universityLogo from '../assets/brand/university-of-sri-jayewardenepura.png';
import sanuka from '../assets/artists/sanuka-wickramasinghe.png';
import microphone from '../assets/home/microphone.png';
import concert1 from '../assets/gallery/concert/concert-01.jpg';
import concert2 from '../assets/gallery/concert/concert-02.jpg';
import concert3 from '../assets/gallery/concert/concert-03.jpg';
import concert4 from '../assets/gallery/concert/concert-04.jpg';
import concert5 from '../assets/gallery/concert/concert-05.jpg';
import concert6 from '../assets/gallery/concert/concert-06.jpg';
import sithPawura1 from '../assets/gallery/sith-pawura/sith-pawura-01.jpg';
import sithPawura2 from '../assets/gallery/sith-pawura/sith-pawura-02.jpg';
import sithPawura3 from '../assets/gallery/sith-pawura/sith-pawura-03.jpg';
import sithPawura4 from '../assets/gallery/sith-pawura/sith-pawura-04.jpg';
import sithPawura5 from '../assets/gallery/sith-pawura/sith-pawura-05.jpg';
import sithPawura6 from '../assets/gallery/sith-pawura/sith-pawura-06.jpg';
import sithPawura7 from '../assets/gallery/sith-pawura/sith-pawura-07.jpg';
import sithPawura8 from '../assets/gallery/sith-pawura/sith-pawura-08.jpg';
import sithPawura9 from '../assets/gallery/sith-pawura/sith-pawura-09.jpg';
import sithPawura10 from '../assets/gallery/sith-pawura/sith-pawura-10.jpg';
import sithPawura11 from '../assets/gallery/sith-pawura/sith-pawura-11.jpg';
import sithPawura12 from '../assets/gallery/sith-pawura/sith-pawura-12.jpg';

// Originals live in src/assets; Astro generates fingerprinted responsive WebP files.
export const homeAssets = {
  brandMark: { source: brandMark, widths: [240,480,864], sizes: "(max-width: 600px) 240px, 430px" },
  brandWordmark: { source: brandWordmark, widths: [120,240], sizes: "120px" },
  universityLogo: { source: universityLogo, widths: [160,320,500], sizes: "160px" },
  sanuka: { source: sanuka, widths: [480,800,1200], sizes: "(max-width: 768px) 90vw, 600px" },
  microphone: { source: microphone, widths: [320,640,960], sizes: "(max-width: 768px) 80vw, 480px" },
  concert1: { source: concert1, widths: [400,800,1200], sizes: "(max-width: 768px) 80vw, 600px" },
  concert2: { source: concert2, widths: [400,800,1200], sizes: "(max-width: 768px) 80vw, 600px" },
  concert3: { source: concert3, widths: [400,800,1200], sizes: "(max-width: 768px) 80vw, 600px" },
  concert4: { source: concert4, widths: [400,800,1200], sizes: "(max-width: 768px) 80vw, 600px" },
  concert5: { source: concert5, widths: [400,800,1200], sizes: "(max-width: 768px) 80vw, 600px" },
  concert6: { source: concert6, widths: [400,800,1200], sizes: "(max-width: 768px) 80vw, 600px" },
  sithPawura1: { source: sithPawura1, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura2: { source: sithPawura2, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura3: { source: sithPawura3, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura4: { source: sithPawura4, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura5: { source: sithPawura5, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura6: { source: sithPawura6, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura7: { source: sithPawura7, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura8: { source: sithPawura8, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura9: { source: sithPawura9, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura10: { source: sithPawura10, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura11: { source: sithPawura11, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
  sithPawura12: { source: sithPawura12, widths: [320,580,960], sizes: "(max-width: 768px) 90vw, 400px" },
} as const;

export type HomeAssetKey = keyof typeof homeAssets;
