# CitySathi Implementation Tasks

## Completed
- Removed the officer login account-setup prompt and changed Activate account to Register.
- Removed the officer profile dropdown arrow and dashboard welcome subtitle.
- Renamed the officer map navigation label to Map Monitoring.
- Removed AI map status, assignment banner, worker legend item, prohibited popup fields, and monitoring-only section.
- Removed the Officer Responsibilities section.
- Corrected Bagalkote location spelling in officer complaint rendering.
- Connected officer complaint status actions to the existing complaint status API.
- Added backend handling for New/Pending to Assigned, Assigned to In Progress, and In Progress to Resolved transitions.
- Added resolution-photo and remarks validation, resolution metadata, citizen notification creation, and citizen resolution-photo endpoint.
- Added original complaint photo handling for officer and citizen complaint responses.

## Pending / Verification Required
- Citizen and officer/admin frontend builds passed.
- Backend Python compileall passed.
- Focused complaint/admin backend tests passed: 49 tests and 25 subtests.
- Browser-level officer/citizen lifecycle verification with real authentication and MongoDB data remains pending external manual verification.

## Complaint Priority Calculation
- Added bounded, cached OSM Overpass nearest-road classification and severity-based priority calculation.
- Added safe no-GPS, no-matching-road, and OSM-unavailable fallbacks.
- Persisted calculated priority, inferred severity, road class, scoring metadata, and classification status on both complaint-creation paths.
- Exposed the new fields through citizen, officer, and administrator APIs and details views.
- Verified priority scenarios and complaint APIs: 79 tests passed, with 29 subtests passing.
- Citizen and admin/officer frontend production builds passed; locale JSON and Python syntax validation passed.
- Existing complaint backfill applied to all 22 MongoDB complaints using the documented fallback when OSM was unavailable: 17 had coordinates but Overpass returned rate-limit/server/timeout failures; 5 had no coordinates.
- Backfill results: 18 Medium, 3 High, and 1 Low; all 22 records received priority metadata, the complaint count stayed at 22, and a before/after snapshot confirmed all non-priority fields were preserved.
- Migration and priority tests pass (13 tests and 4 subtests); authenticated browser-level lifecycle verification remains pending.
