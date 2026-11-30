# Task Brief: 4-Band Resistor Color Code Calculator (`index.html`)

## Goal
Create a single-file, dark-themed, mobile-friendly 4-band resistor color code calculator web app in Thai at `./index.html`.

## Requirements
1. **Single Self-Contained File**:
   - Output file: `./index.html` at the workspace root.
   - All CSS and JavaScript must be inline inside `index.html`. Do not depend on external CDNs, stylesheets, scripts, or icon/font URLs so it works offline.
   - Work only in `C:\Users\l3eer\my-team`. Do not modify or delete existing files (`GEMINI.md`, `hello.txt`).

2. **Language & Theme**:
   - Set `<html lang="th">` and write all UI labels, headings, color names, unit names, presets, and explanatory text in Thai.
   - Use a modern **dark theme** (`#0f172a` / `#111827`-style dark background, high-contrast light text, clear cards, and crisp borders around dark band swatches like Black/Brown so they stand out cleanly).
   - Ensure **mobile-friendly responsive design**:
     - Include proper `<meta name="viewport" content="width=device-width, initial-scale=1.0">`.
     - No horizontal scrolling on narrow mobile screens (e.g., 360px width).
     - Touch-friendly controls (buttons/chips/selectors at least ~44px tap target height) with clear active/selected states.

3. **4-Band Resistor Functionality**:
   - **Live Visual Resistor Graphic**:
     - Display an SVG (or clean responsive CSS) resistor body with leads and 4 colored bands that update immediately when any band changes, with clear spacing showing Band 4 (tolerance) separated slightly to the right.
   - **Band Selectors (4 Bands)**:
     - **แถบที่ 1 (หลักแรก / หลักสิบ)**: น้ำตาล (1), แดง (2), ส้ม (3), เหลือง (4), เขียว (5), น้ำเงิน (6), ม่วง (7), เทา (8), ขาว (9).
     - **แถบที่ 2 (หลักที่สอง / หลักหน่วย)**: ดำ (0), น้ำตาล (1), แดง (2), ส้ม (3), เหลือง (4), เขียว (5), น้ำเงิน (6), ม่วง (7), เทา (8), ขาว (9).
     - **แถบที่ 3 (ตัวคูณ)**: ดำ (×1 Ω), น้ำตาล (×10 Ω), แดง (×100 Ω), ส้ม (×1 kΩ), เหลือง (×10 kΩ), เขียว (×100 kΩ), น้ำเงิน (×1 MΩ), ม่วง (×10 MΩ), เทา (×100 MΩ), ขาว (×1 GΩ), ทอง (×0.1 Ω), เงิน (×0.01 Ω).
     - **แถบที่ 4 (ค่าความคลาดเคลื่อน)**: น้ำตาล (±1%), แดง (±2%), เขียว (±0.5%), น้ำเงิน (±0.25%), ม่วง (±0.1%), เทา (±0.05%), ทอง (±5%), เงิน (±10%).
   - **Default State & Quick Presets**:
     - Start with a sensible default (e.g., Brown-Black-Red-Gold = `1 kΩ ±5%` or Yellow-Violet-Red-Gold = `4.7 kΩ ±5%`).
     - Include a few quick preset buttons in Thai for common values (e.g., `220 Ω`, `1 kΩ`, `4.7 kΩ`, `10 kΩ`) to make testing and mobile use convenient.
   - **Accurate Calculation & Formatting**:
     - Avoid floating-point precision glitches (e.g. `47 * 0.1` must format cleanly as `4.7 Ω`, not `4.700000000000001 Ω`; `47 * 0.01` must format cleanly as `0.47 Ω`).
     - Display:
       - Primary formatted resistance value with appropriate unit (`Ω`, `kΩ`, `MΩ`, `GΩ`) and tolerance (e.g., `4.7 kΩ ±5%`).
       - Exact value in Ohms (e.g., `4,700 Ω`) and calculated tolerance range (min – max).
       - Short formula breakdown in Thai showing how the selected bands produce the result (e.g., `(47) × 100 Ω ±5%`).

## Verification
1. Verify `index.html` exists at the workspace root and uses no external CSS/JS/font links.
2. Verify all calculation cases cleanly (avoiding floating-point artifacts) by running a check script if Node.js or another runtime is available in the workspace:
   - Red-Red-Brown-Gold -> `220 Ω`, `±5%` (min `209 Ω`, max `231 Ω`)
   - Brown-Black-Red-Gold -> `1 kΩ`, `±5%` (min `950 Ω`, max `1,050 Ω`)
   - Yellow-Violet-Red-Gold -> `4.7 kΩ`, `±5%`
   - Yellow-Violet-Gold-Brown -> `4.7 Ω`, `±1%`
   - Yellow-Violet-Silver-Gold -> `0.47 Ω`, `±5%`
   - Brown-Black-Green-Gold -> `1 MΩ`, `±5%`
   - Brown-Black-White-Silver -> `10 GΩ`, `±10%`
3. Check HTML/JS syntax validity and ensure no unrelated files were changed. Report anything you could not verify (e.g., live mobile browser rendering if no browser tool is available).

## Review Feedback (Fix Round 1)
Please fix the following issues found during review of `index.html`:
1. **Double `×` in `#formula`**: `m.display` starts with `×` (e.g. `×100 Ω`), so `update()` currently outputs `(10) × ×100 Ω ±5%`. Fix it so `#formula` outputs `(10) × 100 Ω ±5%` (single `×`).
2. **Display exact value in Ohms**: In the result area, show the exact resistance in Ohms (e.g. `ค่าเต็ม 4,700 Ω`) alongside or above the min–max tolerance range so users see both the scaled value (`4.7 kΩ`) and exact Ohms (`4,700 Ω`).
3. **Large-number precision in `fmt(n)`**: `Math.round((n + Number.EPSILON) * 1e8) / 1e8` exceeds `Number.MAX_SAFE_INTEGER` when `n` is in the billions (e.g. `99 GΩ` ± `0.05%` -> `98,950,500,000`). Use `Number(n.toPrecision(12))` (or equivalent safe rounding) and verify both `0.47 Ω` / `4.7 Ω` and `99 GΩ` (`98,950,500,000 Ω`) format accurately.
4. **Color indicator & CSS cleanup**: Show a live color swatch badge on each band card reflecting the selected color (with a visible border for dark colors like Black/Brown), and remove any unused CSS rules.
5. **Verify DOM behavior**: In Node.js, verify not only the pure math helper but also that the formula string has no `× ×` and that `update()` works cleanly with a minimal DOM mock.

## Review Feedback (Fix Round 2)
Please fix the following issues and apply the completed app directly to **`./index.html`** at the workspace root (`C:\Users\l3eer\my-team\index.html`):
1. **Target file location**: Write the final file to `./index.html` (`C:\Users\l3eer\my-team\index.html`), NOT `.team/index.html`. ("Work only in this folder" means the workspace root `C:\Users\l3eer\my-team`.)
2. **Band 1 options (1–9 only)**: Band 1 (`หลักสิบ`) must ONLY list `น้ำตาล (1)` through `ขาว (9)` (`colors.slice(1, 10)`). Do NOT include `ดำ (0)` in Band 1. Keep `ดำ (0)` in Band 2 (`หลักหน่วย`). Update preset indices and `update()` lookup accordingly.
3. **Fix duplicate `Ω` in Band 3 `<option>` labels**: Fix `optionList` so Band 3 options read `(×1 kΩ)`, `(×1 MΩ)`, `(×1 GΩ)` instead of `(×1 kΩ Ω)`, `(×1 MΩ Ω)`, `(×1 GΩ Ω)`.
4. **Verify `./index.html` directly in Node.js**:
   - Confirm Band 1 `<option>` list has 9 items starting with `น้ำตาล (1)` and has no `ดำ`.
   - Confirm Band 3 `<option>` list has no `kΩ Ω`, `MΩ Ω`, or `GΩ Ω`.
   - Confirm all calculation cases (including `220 Ω`, `1 kΩ`, `4.7 kΩ`, `4.7 Ω`, `0.47 Ω`, `1 MΩ`, `10 GΩ`, and `99 GΩ` range `98,950,500,000 Ω – 99,049,500,000 Ω`) and `#formula` (single `×`) pass on `./index.html`.
