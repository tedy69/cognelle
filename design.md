# Cognelle design specification

Status: implementation contract. Product name: Cognelle. Platform: responsive web, macOS-inspired desktop and iOS-inspired mobile. This is an original interface, not an Apple app or pixel-for-pixel clone.

## 1. Design intent
A quiet, native-feeling workspace for everyday conversations, reading, and source-grounded research. Draw on macOS split views, document inspectors, Spotlight search, and iOS adaptive sheets. Keep the conversation and reading surfaces clear. Use translucent navigation over a neutral base, solid reading surfaces, compact controls, and restrained motion. Keep browser-native semantics and original Cognelle artwork.

## 2. Visual tokens
Use semantic CSS variables consumed by Tailwind/shadcn; values below are initial palette to implement and contrast-test. Use `color-scheme` and `data-theme` or class consistently. Persist system/light/dark preference and prevent flash on first paint.

| Token | Light | Dark | Role |
|---|---|---|---|
| canvas | #F1F2F5 | #141518 | App surround |
| surface | #FFFFFF | #1C1D21 | Reading pane |
| surface-muted | #F6F7F9 | #23252A | Lists, code |
| surface-raised | #FFFFFF | #2B2D33 | Menus/dialogs |
| sidebar | #E9EBEF | #1E2025 | Navigation base |
| text | #17181C | #F2F3F5 | Primary |
| text-secondary | #50545E | #B4B8C2 | Secondary |
| text-muted | #626773 | #999FAA | Metadata |
| border | #D7DAE1 | #383B43 | Structural boundaries |
| accent | #0066D6 | #69ADFF | Links/focus/selection |
| accent-solid | #0063CC | #0A64CE | Primary button, white label |
| selection | #DCEBFF | #233C5C | Selected rows |
| success | #217A47 | #65D49A | Ready |
| warning | #8A5700 | #E9B65C | Attention |
| danger | #B42332 | #FF8994 | Destructive |

Avoid applying translucent color to small text. Test actual blended surfaces and primary button contrast against WCAG 2.2 AA, adjust if necessary. Use semantic status icons + labels, never color alone. Accent is a deliberate system-blue starting choice; Cognelle uses this palette.

```css
:root {
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Consolas, monospace;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
  --space-5: 20px; --space-6: 24px; --space-8: 32px; --space-10: 40px;
  --radius-control: 8px; --radius-panel: 12px; --radius-composer: 18px;
  --radius-dialog: 18px; --radius-pill: 999px;
  --motion-fast: 120ms; --motion-normal: 200ms; --motion-slow: 280ms;
  --ease-standard: cubic-bezier(.2,.75,.25,1);
}
```
Use platform system fonts; do not redistribute SF Pro or SF Symbols. Lucide 16–20px, 1.6–1.8 stroke width, consistent optical alignment. Use a single icon family. No external font calls required.

Typography: app title 17/24 semibold; screen title 24/32 semibold desktop, 28/34 mobile large title where appropriate; section 16/24 semibold; navigation 13/20 medium desktop; body 14/22 desktop UI, reading 16/26, mobile UI 16/24; captions 12/18; code 13/21 monospace. Use tabular numerals for latency/usage. Avoid uppercase except small optional group label. Keep reading line length ~65–78 characters; do not shrink body to fit panes.

## 3. Materials and depth
Use three levels: opaque content, subtle sidebar/toolbar material, floating popover/dialog. Glass only for toolbar, mobile tab bar, floating composer edge or inspector header when background actually changes. Start with 85–94% opaque theme surface, `backdrop-filter: blur(16px) saturate(125%)`, thin border, fallback opaque via `@supports`; ensure legibility and no blur on text itself. Do not blur entire app or nest glass. Limit simultaneous blurred surfaces on mobile. Prefer a 1px border to shadows for split panes; popover shadow light `0 8px 28px rgb(0 0 0 / .12)`, dark `0 8px 28px rgb(0 0 0 / .32)`. Focus ring 2px accent with 2px offset. No permanent glow. Reduced transparency toggle optional; respect contrast preferences and opaque fallback.

## 4. App shell and responsive behavior
Desktop (>=1280px): left navigation 248px default (min 216, max 320), central flexible content min ~440px, optional right source inspector 340px (min 300, max 440). Toolbar 52px. App fills `100dvh`; each pane owns its scroll, not body; main content uses min-width:0/min-height:0. Sidebar collapses via toolbar and keyboard; inspector opens on source selection, never takes space when closed. Persist pane sizes locally, clamp to viewport, use keyboard-accessible resize handles or explicit size presets. At 1440px with inspector open central area ~852px. Main transcript centered max 760px with 24–32px padding.

```text
Desktop — 1440px
┌──────────────────┬────────────────────────────────────┬────────────────────┐
│ Workspace     ▾  │ ☰  Conversation title          ⓘ │ Sources           ×│
│ + New chat       ├────────────────────────────────────┼────────────────────┤
│ Search     ⌘K    │                                    │ policy.pdf         │
│                  │      User question                 │ Page 4 of 12       │
│ Cognelle Ask     │                                    │ ┌────────────────┐ │
│ Library          │      Knowledge answer              │ │ PDF page       │ │
│ Cognelle Lab     │      Evidence and findings [1]     │ │                │ │
│                  │      Source chips                  │ │                │ │
│ Recent chats     │                                    │ └────────────────┘ │
│ · Conversation   │                                    │ Retrieved excerpt  │
│ · Conversation   │   ┌────────────────────────────┐   │ Previous / next    │
│                  │   │ Ask Cognelle                │   │                    │
│ Settings/Profile │   │ ⊕  Auto ▾  3 sources Send ↑ │   │                    │
└──────────────────┴───┴────────────────────────────┴───┴────────────────────┘
```
Tablet (768–1279): sidebar collapsible, inspector overlay/docked only if enough main width. At 768–1023 use navigation drawer or compact sidebar, document inspector as sheet/panel. Phone (<768): single-column, iOS-style top navigation, bottom tabs Chat/Library/Lab/Settings when appropriate, full-height chat detail with back button, composer above keyboard and safe area; citation opens a bottom sheet (expand to full screen). No hidden desktop-only essential functionality. Use `env(safe-area-inset-*)`, dynamic viewport units and test real keyboard behavior; avoid fixed overlapping composer/tab bar. Mobile touch targets min 44x44 CSS px, desktop dense controls 28–36px with adequate spacing. No horizontal body scroll at 320px; code/tables may scroll within bounded containers.

## 5. Navigation and screens
### Sidebar / toolbar
Workspace switcher top (single-workspace flow still clear), prominent New chat button, Search (Cmd/Ctrl+K), Chat, Library, Retrieval Lab, recent conversations with contextual menu, footer profile/settings. Active row subtle blue fill, no large card treatment. Label icons; collapse long names with accessible full text. Toolbar has sidebar toggle, breadcrumb/title, relevant context actions, inspector toggle. Use hover hints for unlabeled desktop controls; no fake traffic lights. Search opens Spotlight-inspired dialog with grouped actual conversation/document matches, keyboard arrows and Enter, Escape returns focus. If global search deferred, label accurately and implement basic name search, not inert UI.

### Chat
The empty state opens with **Ask Cognelle** and “Ask a general question or find answers in your documents.” Show three concise prompts suited to the selected mode. General prompts work with an empty Library. In Knowledge, show the inline hint “Knowledge needs ready sources to support an answer.” Keep send available so the conversation can show an explicit insufficient-evidence response.

In the transcript, align user bubbles to the right with a subdued neutral fill and place assistant text on the flat reading surface. Use the saved turn outcome for the compact **General answer**, **Knowledge answer**, or **Insufficient evidence** label. Grounded turns show numbered inline buttons and source chips. Show copy, retry, and stop controls with accessible labels. Use AI Elements and Streamdown to render Markdown headings, lists, links, copyable code, and tables. Enable math when configured. Preserve selection while tokens arrive and follow the bottom only when the user is near it. Otherwise show a jump control.

Use a compact composer with an 18px rounded solid surface, a thin border, and a modest shadow. The first row is the **Ask Cognelle** textarea. It grows to 160px and then scrolls within the control. The lower row has the attachment control, a small **Auto**, **General**, or **Knowledge** menu, the source scope when applicable, and **Send** or **Stop** at the right edge. New conversations start in Auto. General shows the mode menu and send controls. Auto and Knowledge expose all ready sources or an explicit selection, including zero sources. Show the actual selection and indicate unavailable or queued documents where relevant. Restore mode and scope when returning to a conversation. Keep the controls within the composer and usable at 320px.

Enter sends, Shift+Enter adds a line, and composition remains available for IME input. Give mobile users a visible send button. Surface rate limits and failures near the composer and preserve the input on failure.

### Sources
Header with filename, close, page indicator, optional download if authorized. PDF rendered at fit-width with zoom, page nav, responsive scroll. On citation click navigate to exact page and show supporting excerpt and chunk metadata. Highlight in PDF only if coordinate mapping actually exists; otherwise highlight excerpt separately, never approximate bounding boxes. TXT/MD preview as plain safe text or sanitized Markdown, locate offsets when valid. Show citation number, source title, excerpt, page and retrieval metadata where meaningful. Deleted source gets explicit unavailable state. Desktop panel can remain open across messages; mobile sheet supports close, drag affordance only if real gesture implemented, accessible focus restoration.

### Library
macOS Finder-inspired content list with title, type icon, status, pages, size, modified time, contextual actions. Toolbar Import, search, filter, list density optional. Prefer table/list rather than grid of decorative cards. Desktop columns collapse to title/status on mobile; row opens detail. Drop zone on empty state or explicit upload modal, not permanently oversized. Upload feedback shows queued/extracting/splitting/embedding/ready/failed stages derived from server. Use indeterminate progress when no count known. Failed row retry and human-readable error. Delete confirmation names document and explains citation impact; destructive button red only here. Bulk actions optional only if fully implemented.

### Cognelle Lab
Desktop: query/config rail (280–320px) and results pane. Mobile: stacked config and results, advanced settings collapsible. Controls: strategy segmented switch (Semantic/Keyword/Hybrid), scope, top K slider with accessible numeric input, candidate count, optional similarity threshold clearly semantic-only; advanced RRF k/context budget. Compare runs using same query/scope. Show actual duration, candidates and final chunks; list cards compact with rank, filename/page, excerpt and branch-specific score label. RRF scores not percentages. Display token estimates explicitly as estimates. Show retrieval path and ranking explanation based on actual data. Empty state instructs query; loading skeleton; error and retry; cancel stale requests. No simulated dashboards. Optional answer generation separate from retrieval run; no automatic expensive calls while dragging sliders.

### Settings / authentication
iOS grouped settings style: account, workspace, appearance (System/Light/Dark), usage and data handling. Simple rows with labels, values and disclosure controls. No fake paid plan or model health indicators. Usage based on server quotas and real recorded events. Explain cloud processing and source deletion. Sign-in simple centered form, proper autofill, labels, errors, no fake social auth. No publicly exposed signup by default unless configured.

## 6. Interaction and state matrix
| Component | Required states |
|---|---|
| Button | default, hover, pressed, focus, disabled, loading (stable width) |
| Navigation row | default, hover, active, keyboard focus, menu open |
| Composer | empty, typing, mode selection, sending, streaming, stopped, failed, quota reached |
| Answer | general, grounded, insufficient evidence |
| Document row | queued, processing, ready, failed, deleting, unavailable |
| Citation | default, hover, selected, invalid, missing/deleted |
| Inspector | closed, loading, preview ready, parse failure, unavailable |
| Lab | empty, running, success, zero results, canceled, failure |
| Dialog/sheet | opening, open, submitting, error, closing |
Use skeletons for structural loading, not spinners everywhere; aria-busy as needed. Empty states should state what happened and a single next action. Toasts for noncritical confirmations, inline persistent errors for failures requiring action. Never rely on toast alone for quota/ingestion error.

## 7. Motion and accessibility
CSS transitions by default, no animation dependency required. Hover/pressed 120ms, sidebar/inspector 200ms, mobile sheet 280ms; opacity/transform preferred for overlays, no bouncing on every token. Respect `prefers-reduced-motion` (remove nonessential animation and smooth scroll). No decorative Three.js, parallax or splash screen. Use native-like keyboard shortcuts: Cmd/Ctrl+K search, Cmd/Ctrl+Shift+O import only if not conflicting with browser, Escape close top overlay, Enter/Shift+Enter composer; avoid overriding browser/system shortcuts where conflicting, document available bindings. Accessible landmarks, heading order, skip link, visible focus, dialog focus trapping/restoration, semantic controls, ARIA only where needed, screen-reader announcements at meaningful message/status boundaries rather than per streamed token. WCAG 2.2 AA target, 200% zoom, dark/light, reduced motion, keyboard-only. For contrast/zoom issues, fix tokens/layout instead of hiding content. Use localized-friendly layouts and avoid truncating essential text.

## 8. UI implementation checklist
Build semantic token layer and shadcn variants first; customize copied AI Elements components while retaining accessibility and streaming behavior. Use `Button`, `Tooltip`, `Dialog`, `Sheet`, `DropdownMenu`, `Command`, `Popover`, `ScrollArea` selectively; no nested scrolling without reason. Use CSS grid/flex and accessible pane resizing. All interactions connected to actual app state; no placeholder dead buttons, fake data or hidden error states. Prefer lightweight rendering, lazy-load PDF viewer/lab, avoid full-page rerenders for streaming, respect mobile performance. Test at 1440x900, 1280x800, 1024x768, 768x1024, 390x844, 320px; light/dark and keyboard, source inspector open/closed, long filenames and Markdown, upload error, zero results and quota exhausted. Capture real screenshots after implementation. Verify no clipped controls, text contrast, touch targets, no overflow and accessible focus. Record unresolved limitations, not invented success.

## 9. Reference system
Use these as design principles rather than assets to copy:
- Apple Human Interface Guidelines — https://developer.apple.com/design/human-interface-guidelines/
- Materials — https://developer.apple.com/design/human-interface-guidelines/materials
- Sidebars — https://developer.apple.com/design/human-interface-guidelines/sidebars
- Toolbars — https://developer.apple.com/design/human-interface-guidelines/toolbars
- AI Elements — https://elements.ai-sdk.dev/
- shadcn/ui — https://ui.shadcn.com/
- WCAG 2.2 — https://www.w3.org/TR/WCAG22/

Design choices are proposed, not screenshot-verified. Actual browser rendering, contrast and mobile keyboard behavior must be validated during implementation.
