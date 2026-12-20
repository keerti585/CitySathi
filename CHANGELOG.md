# Changelog

## Unreleased

### Responsive interface
- Matched Administrator and Officer mobile navigation to the existing Citizen drawer pattern, including touch-friendly controls, backdrop dismissal, Escape handling, and scroll locking.
- Isolated Administrator Leaflet map stacking contexts so map panes remain confined to their own containers instead of painting over mobile navigation or unrelated page content.
- Improved Administrator and Officer tablet/mobile layouts for navigation, dashboard grids, tables, maps, forms, dropdowns and modals while preserving existing routes and workflows.
- Kept the existing responsive portal selection design and confirmed the Citizen application remains unchanged.
- Fixed the missing viewport metadata that caused physical phones to render the Authority app at desktop layout width; portal cards now stack below 768px.
- Tightened the Administrator and Officer mobile login layouts and added a branded Officer mobile header while retaining desktop/tablet sidebar behavior from 768px upward.
- Removed the Authority app's 320px minimum-width overflow and adjusted the Officer profile breakpoint to prevent clipping at 1024px.
- Verified Administrator routes and Officer dashboard views across six mobile widths, including drawer dismissal, scroll lock, logout, complaint details and page overflow; tablet/desktop layouts and both production builds also passed.
- Restored readable Officer drawer labels by removing the legacy mobile rule that zero-sized navigation text; icons and labels now align side by side, with Logout retained at the bottom.

### Console warning fixes
- Prevented an undefined status option from being rendered without a React key in Officer Management.
- Made Reports & Analytics breakdown keys distinguish repeated region labels while preserving every location row.
- Verified both pages with fixture data and confirmed no React key warnings; checked Officer login/dashboard for Tracking Prevention messages and found none to reproduce. No backend, authentication, or Citizen files were changed.
