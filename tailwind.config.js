/** @type {import('tailwindcss').Config} */
module.exports = {
    content: [
      "./src/**/*.{js,jsx,ts,tsx}",
      "./public/index.html"
    ],
    theme: {
      extend: {
        colors: {
          // Primary Colors
          'primary': '#2D5A27', // deep forest green
          'primary-foreground': '#FFFFFF', // white
          'primary-tint': '#E8F1E4', // pale green strip (version banner)
          'primary-deep': '#1F3D1B', // dark green text on primary-tint
          
          // Secondary Colors
          'secondary': '#8B4513', // warm earth brown
          'secondary-foreground': '#FFFFFF', // white
          
          // Accent Colors
          'accent': '#DAA520', // refined gold
          'accent-foreground': '#1A1A1A', // near-black
          
          // Background Colors
          'background': '#FAFAFB', // brand grey
          'surface': '#FFFFFF', // pure white
          
          // Text Colors
          'text-primary': '#0E0D0C', // brand ink
          'text-secondary': '#515152', // brand muted
          'text-tertiary': '#8A8A90', // brand soft
          
          // Status Colors
          'success': '#10B981', // emerald green (distinct from primary)
          'success-foreground': '#FFFFFF', // white
          
          'warning': '#D97706', // warm amber
          'warning-foreground': '#FFFFFF', // white
          
          'error': '#DC2626', // clear red
          'error-foreground': '#FFFFFF', // white
          
          // Border Colors
          'border': '#E9E9EC', // brand hairline
          'border-muted': 'rgba(233, 233, 236, 0.5)', // soft gray with opacity
          'surface-sidebar': '#F9F9F9',   // sidebar shell background
          'surface-dim': '#FFFFFF',       // main content area background

          // Neutral scale remapped to ClinicMD's cool greys so the hundreds of
          // gray-* utilities follow the same neutrals without per-file edits.
          'gray': {
            50: '#FAFAFB',
            100: '#F4F4F6',
            200: '#E9E9EC',
            300: '#DCDCE0',
            400: '#9A9AA0',
            500: '#6B6B6E',
            600: '#515152',
            700: '#3A3A40',
            800: '#2A2A30',
            900: '#0E0D0C',
            950: '#080914',
          },
        },
        fontFamily: {
          'heading': ['Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
          'body': ['Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
          'caption': ['Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
          'accent': ['Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
          'data': ['Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
          'mono': ['JetBrains Mono Variable', 'ui-monospace', 'monospace'],
          'sans': ['Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
          'serif': ['Inter Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        },
        fontWeight: {
          'heading-normal': '400',
          'heading-medium': '500',
          'heading-semibold': '600',
          'body-normal': '400',
          'body-medium': '500',
          'caption-normal': '400',
          'data-normal': '400',
        },
        boxShadow: {
          // Flat: hairline borders do the work, shadows only lift overlays.
          'spa-resting': '0 1px 2px rgba(14,13,12,0.04)',
          'spa-elevated': '0 12px 32px rgba(14,13,12,0.08), 0 0 0 1px #E9E9EC',
          'spa-modal': '0 20px 40px rgba(14,13,12,0.12), 0 0 0 1px #E9E9EC',
        },
        borderRadius: {
          'spa': '6px',
          'spa-lg': '8px',
        },
        transitionDuration: {
          'fast': '150ms',
          'normal': '200ms',
          'slow': '300ms',
        },
        transitionTimingFunction: {
          'spa-smooth': 'cubic-bezier(0.4, 0, 0.2, 1)',
          'spa-out': 'ease-out',
        },
        fontSize: {
          'xs': ['0.8125rem', { lineHeight: '1.125rem' }], // 13px — Shopify minimum
          // BoardUI type scale (github.com/BoardUI/boardui, MIT), generated from styles/typography.css (ZNLY-491)
          'large-title-regular': ['4rem', { lineHeight: '5rem', letterSpacing: '0', fontWeight: '400' }],
          'large-title-medium': ['4rem', { lineHeight: '5rem', letterSpacing: '0', fontWeight: '500' }],
          'large-title-semibold': ['4rem', { lineHeight: '5rem', letterSpacing: '0', fontWeight: '600' }],
          'large-title-bold': ['4rem', { lineHeight: '5rem', letterSpacing: '0', fontWeight: '700' }],
          'display-1-regular': ['3.5rem', { lineHeight: '4.5rem', letterSpacing: '0', fontWeight: '400' }],
          'display-1-medium': ['3.5rem', { lineHeight: '4.5rem', letterSpacing: '0', fontWeight: '500' }],
          'display-1-semibold': ['3.5rem', { lineHeight: '4.5rem', letterSpacing: '0', fontWeight: '600' }],
          'display-1-bold': ['3.5rem', { lineHeight: '4.5rem', letterSpacing: '0', fontWeight: '700' }],
          'display-2-regular': ['3rem', { lineHeight: '4rem', letterSpacing: '0', fontWeight: '400' }],
          'display-2-medium': ['3rem', { lineHeight: '4rem', letterSpacing: '0', fontWeight: '500' }],
          'display-2-semibold': ['3rem', { lineHeight: '4rem', letterSpacing: '0', fontWeight: '600' }],
          'display-2-bold': ['3rem', { lineHeight: '4rem', letterSpacing: '0', fontWeight: '700' }],
          'display-3-regular': ['2.5rem', { lineHeight: '3.375rem', letterSpacing: '0', fontWeight: '400' }],
          'display-3-medium': ['2.5rem', { lineHeight: '3.375rem', letterSpacing: '0', fontWeight: '500' }],
          'display-3-semibold': ['2.5rem', { lineHeight: '3.375rem', letterSpacing: '0', fontWeight: '600' }],
          'display-3-bold': ['2.5rem', { lineHeight: '3.375rem', letterSpacing: '0', fontWeight: '700' }],
          'display-4-regular': ['2rem', { lineHeight: '2.75rem', letterSpacing: '0', fontWeight: '400' }],
          'display-4-medium': ['2rem', { lineHeight: '2.75rem', letterSpacing: '0', fontWeight: '500' }],
          'display-4-semibold': ['2rem', { lineHeight: '2.75rem', letterSpacing: '0', fontWeight: '600' }],
          'display-4-bold': ['2rem', { lineHeight: '2.75rem', letterSpacing: '0', fontWeight: '700' }],
          'title-1-regular': ['1.5rem', { lineHeight: '2.125rem', letterSpacing: '0', fontWeight: '400' }],
          'title-1-medium': ['1.5rem', { lineHeight: '2.125rem', letterSpacing: '0', fontWeight: '500' }],
          'title-1-semibold': ['1.5rem', { lineHeight: '2.125rem', letterSpacing: '0', fontWeight: '600' }],
          'title-1-bold': ['1.5rem', { lineHeight: '2.125rem', letterSpacing: '0', fontWeight: '700' }],
          'title-2-regular': ['1.25rem', { lineHeight: '1.625rem', letterSpacing: '0', fontWeight: '400' }],
          'title-2-medium': ['1.25rem', { lineHeight: '1.625rem', letterSpacing: '0', fontWeight: '500' }],
          'title-2-semibold': ['1.25rem', { lineHeight: '1.625rem', letterSpacing: '0', fontWeight: '600' }],
          'title-2-bold': ['1.25rem', { lineHeight: '1.625rem', letterSpacing: '0', fontWeight: '700' }],
          'title-3-regular': ['1.125rem', { lineHeight: '1.5rem', letterSpacing: '0', fontWeight: '400' }],
          'title-3-medium': ['1.125rem', { lineHeight: '1.625rem', letterSpacing: '0', fontWeight: '500' }],
          'title-3-semibold': ['1.125rem', { lineHeight: '1.625rem', letterSpacing: '0', fontWeight: '600' }],
          'title-3-bold': ['1.125rem', { lineHeight: '1.625rem', letterSpacing: '0', fontWeight: '700' }],
          'headline-regular': ['1rem', { lineHeight: '1.375rem', letterSpacing: '0', fontWeight: '400' }],
          'headline-medium': ['1rem', { lineHeight: '1.375rem', letterSpacing: '0', fontWeight: '500' }],
          'headline-semibold': ['1rem', { lineHeight: '1.375rem', letterSpacing: '0', fontWeight: '600' }],
          'headline-bold': ['1rem', { lineHeight: '1.375rem', letterSpacing: '0', fontWeight: '700' }],
          'body-regular': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '0', fontWeight: '400' }],
          'body-medium': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '0', fontWeight: '500' }],
          'body-semibold': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '0', fontWeight: '600' }],
          'body-bold': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '0', fontWeight: '700' }],
          'body-2-regular': ['0.8125rem', { lineHeight: '1.125rem', letterSpacing: '0', fontWeight: '400' }],
          'body-2-medium': ['0.8125rem', { lineHeight: '1.125rem', letterSpacing: '0', fontWeight: '500' }],
          'body-2-semibold': ['0.8125rem', { lineHeight: '1.125rem', letterSpacing: '0', fontWeight: '600' }],
          'body-2-bold': ['0.8125rem', { lineHeight: '1.125rem', letterSpacing: '0', fontWeight: '700' }],
          'caption-1-regular': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.15px', fontWeight: '400' }],
          'caption-1-medium': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.15px', fontWeight: '500' }],
          'caption-1-semibold': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.15px', fontWeight: '600' }],
          'caption-1-bold': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.15px', fontWeight: '700' }],
          'caption-2-regular': ['0.6875rem', { lineHeight: '0.9375rem', letterSpacing: '0.2px', fontWeight: '400' }],
          'caption-2-medium': ['0.6875rem', { lineHeight: '0.9375rem', letterSpacing: '0.2px', fontWeight: '500' }],
          'caption-2-semibold': ['0.6875rem', { lineHeight: '0.9375rem', letterSpacing: '0.2px', fontWeight: '600' }],
          'caption-2-bold': ['0.6875rem', { lineHeight: '0.9375rem', letterSpacing: '0.2px', fontWeight: '700' }],
        },
        spacing: {
          'touch': '44px',
        },
        zIndex: {
          'app-banner': '40', // the top strip: below the header / sidebar / side panel, which overlap its bottom edge
          'app-banner-edge': '45', // the soft shadow the app card casts up onto the strip: above the strip, below the header / sidebar
          'sticky-filter': '50',
          'header': '100',
          'customer-header': '100',
          'sidebar': '200',
          'staff-sidebar': '200',
          'dropdown': '300',
          'popover': '1125',
          'toast': '1150',
          'modal': '1000',
          'modal-overlay': '1100',
          'notification': '1200',
          'lock': '1300',
        },
        animation: {
          'pulse-gentle': 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
          'fade-in': 'fadeIn 200ms cubic-bezier(0.4, 0, 0.2, 1)',
          'slide-in': 'slideIn 300ms cubic-bezier(0.4, 0, 0.2, 1)',
          'slide-in-right': 'slideInRight 250ms cubic-bezier(0.4, 0, 0.2, 1)',
          'settle-in': 'settleIn 380ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        },
        keyframes: {
          fadeIn: {
            '0%': { opacity: '0' },
            '100%': { opacity: '1' },
          },
          slideIn: {
            '0%': { transform: 'translateY(-10px)', opacity: '0' },
            '100%': { transform: 'translateY(0)', opacity: '1' },
          },
          slideInRight: {
            '0%': { transform: 'translateX(100%)' },
            '100%': { transform: 'translateX(0)' },
          },
          settleIn: {
            '0%': { transform: 'scale(0.9) translateX(-6px)', opacity: '0' },
            '60%': { transform: 'scale(1.015) translateX(1px)', opacity: '1' },
            '100%': { transform: 'scale(1) translateX(0)', opacity: '1' },
          },
        },
      },
    },
    plugins: [
      require('@tailwindcss/forms'),
      require('tailwindcss-animate'),
      require('@tailwindcss/container-queries'),
    ],
  }