// SPDX-License-Identifier: MPL-2.0
import { defineConfig } from 'astro/config';
import clerk from '@clerk/astro';
import tailwindcss from '@tailwindcss/vite';
import { clerkLoaderRecovery } from './scripts/clerk-loader-recovery.mjs';

// https://astro.build/config
export default defineConfig({
  site: 'https://viramayak.live',
  output: 'static',
  integrations: [
    clerk({
      scriptLoadTimeout: 45000,
      signInUrl: '/sign-in',
      signUpUrl: '/sign-up',
      localization: {
        signIn: {
          start: {
            title: 'Sign in to VIRAMAYAK 2026',
            titleCombined: 'Continue to VIRAMAYAK 2026',
            subtitle: '',
          },
          emailLink: {
            subtitle: 'to continue to VIRAMAYAK 2026',
          },
          phoneCode: {
            subtitle: 'to continue to VIRAMAYAK 2026',
          },
        },
        signUp: {
          start: {
            title: 'Join VIRAMAYAK 2026',
            titleCombined: 'Join VIRAMAYAK 2026',
            subtitle: '',
          },
        },
      },
    }),
  ],
  vite: {
    plugins: [clerkLoaderRecovery(), tailwindcss()],
  }
});
