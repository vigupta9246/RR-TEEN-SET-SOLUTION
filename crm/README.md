# CRM file split

`quotation-system.html` is being split in small, separately tested steps.
One step per pull request; check the CRM on live data before the next one.

1. Styles -> `crm/crm.css` (done)
2. Customer portal -> `crm/portal.js`, worker screen -> `crm/attendance.js` (done)
3. Shared base (dialogs, PDF, CSV, icons, helpers) -> `crm/core.js` (done; Firebase setup and cache stay in the main file for now)
4. One module per area: labour, invoices, quotations, leads, admin

Notes for later steps
- HTML uses inline handlers (`onclick="..."`), so those functions must stay on `window`.
- Shared `let` variables must move into one state object before code that
  reassigns them can live in another module (imports are read-only).
- Bump the `?v=` number whenever a file in this folder changes.
