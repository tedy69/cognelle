# Cognelle Liquid Glass design specification

Cognelle is a responsive, self-hosted intelligence workspace. Its original mark and citation language carry across desktop, tablet, and phone.

## 1. Design intent
A quiet, native-feeling workspace for everyday conversations, reading, and source-grounded research. Draw on macOS split views, document inspectors, Spotlight search, and iOS adaptive sheets. Keep the conversation and reading surfaces clear. Use translucent interaction surfaces over a neutral canvas, opaque reading surfaces, and restrained motion. Keep browser-native semantics and original Cognelle artwork. Energy is 1, rhythm is 2, and motion is 1. The composer is the focal point in an empty chat. During a conversation, the answer and its numbered evidence take precedence.

## 2. Visual tokens
The application stylesheet defines semantic variables consumed by Tailwind and shadcn components. Set `color-scheme` with the resolved theme. The appearance bootstrap applies saved preferences before the first paint.

| Token | Light | Dark | Role |
|---|---|---|---|
| canvas | #F5F5F7 | #101012 | App surround |
| surface | #FFFFFF | #1C1C1E | Reading pane |
| surface-muted | #F4F4F7 | #242426 | Lists, code |
| surface-raised | #FFFFFF | #2B2B30 | Menus/dialogs |
| sidebar | #ECECF1 | #202024 | Navigation base |
| text | #1D1D1F | #F2F3F5 | Primary |
| text-secondary | #50545E | #B4B8C2 | Secondary |
| text-muted | #626773 | #999FAA | Metadata |
| border | #D9D9E0 | #3A3A41 | Structural boundaries |
| accent | #0064D4 | #69ADFF | Links/focus/selection |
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
  --radius-control: 10px; --radius-panel: 12px; --radius-composer: 25px;
  --radius-dialog: 24px; --radius-pill: 999px;
  --motion-fast: 120ms; --motion-normal: 200ms; --motion-slow: 280ms;
  --ease-standard: cubic-bezier(.2,.75,.25,1);
}
```
The Cognelle mark is a custom C with a rounded spine and three angled page edges. Use it in the sidebar, sign-in, Ask, and assistant labels. The [app icon](src/app/icon.svg) sets the mark in white on a solid system-blue tile for browser tabs and repository use.

Use platform system fonts. Lucide supplies functional icons at 16–20px with 1.6–1.8px strokes and consistent optical alignment. No external font calls required.

Typography: app title 17/24 semibold; screen title 24/32 semibold desktop, 28/34 mobile large title where appropriate; section 16/24 semibold; navigation 13/20 medium desktop; body 14/22 desktop UI, reading 16/26, mobile UI 16/24; captions 12/18; code 13/21 monospace. Use tabular numerals for latency/usage. Avoid uppercase except small optional group label. Keep reading line length ~65–78 characters; do not shrink body to fit panes.

## 3. Materials and depth
Keep conversation text, source previews, Library rows, Lab results, and Settings content on opaque surfaces. Float the toolbar and composer over the scrollable pane so real content can pass beneath their translucent surfaces. Directional highlights and two short shadows indicate their height above the content. Appearance selection uses a raised segment inside a recessed track, with the full option labels and native radio controls.

| Variant | Base opacity | Blur when enabled | Saturation | Use |
| --- | ---: | ---: | ---: | --- |
| Clear | 66% | 13 px | 140% | Floating toolbar |
| Regular | 74% | 18 px | 150% | Composer |
| Frosted | 88% | 26 px | 160% | Contextual overlays |
| Solid | 100% | None | None | Opaque fallback with the same outline and hierarchy |

The toolbar and composer use live blur. Sidebar and tab panel edges use the same material colors without a filter. Transient popovers and dialogs make the chrome beneath them opaque while the overlay is open, limiting simultaneous compositing. The Clear preference lowers the three filtered variants to 56%, 64%, and 80%. Reduced Transparency, platform contrast preferences, and browsers without backdrop filtering use opaque bases. Keep blur static and use a visible 2 px focus outline.

## 4. App shell and responsive behavior
Desktop (>=1280px): left navigation 248px default (min 216, max 320), central flexible content min ~440px, optional right source inspector 340px (min 300, max 440). The toolbar is 48 px high with a 9 px top inset. The scroll pane reserves space for the toolbar at rest and scrolls beneath it. App fills `100dvh`; each pane owns its scroll, not body; main content uses min-width:0/min-height:0. Sidebar collapses via toolbar and keyboard; inspector opens on source selection, never takes space when closed. Persist pane sizes locally, clamp to viewport, use keyboard-accessible resize handles or explicit size presets. At 1440px with inspector open central area ~852px. Main transcript centered max 760px with 24–32px padding.

```text
Desktop at 1440px
┌──────────────────┬────────────────────────────────────┬────────────────────┐
│ Workspace     ▾  │ ☰  Conversation title          ⓘ │ Sources           ×│
│ + New chat       ├────────────────────────────────────┼────────────────────┤
│ Search     ⌘K    │                                    │ policy.pdf         │
│ Collections      │      User question                 │ Page 4 of 12       │
│ Cognelle Ask     │                                    │ ┌────────────────┐ │
│ Library          │      Knowledge answer              │ │ PDF page       │ │
│ Cognelle Lab     │      Evidence and findings [1]     │ │                │ │
│                  │      Source chips                  │ │                │ │
│ Recent chats     │                                    │ └────────────────┘ │
│ Archived         │                                    │ Retrieved excerpt  │
│ · Conversation   │   ┌────────────────────────────┐   │ Previous / next    │
│                  │   │ Ask Cognelle                │   │                    │
│ Settings/Profile │   │ ⊕  Auto ▾  Model ▾  Send ↑  │   │                    │
└──────────────────┴───┴────────────────────────────┴───┴────────────────────┘
```
Tablet (768–1279): sidebar collapsible, inspector overlay/docked only if enough main width. At 768–1023 use navigation drawer or compact sidebar, document inspector as sheet/panel. Phone (<768): single-column, iOS-style top navigation, bottom tabs Chat/Library/Lab/Settings when appropriate, full-height chat detail with back button, composer above keyboard and safe area; citation opens a bottom sheet (expand to full screen). No hidden desktop-only essential functionality. Use `env(safe-area-inset-*)`, dynamic viewport units and test real keyboard behavior; avoid fixed overlapping composer/tab bar. Mobile touch targets min 44x44 CSS px, desktop dense controls 28–36px with adequate spacing. No horizontal body scroll at 320px; code/tables may scroll within bounded containers.

## 5. Navigation and screens
### Sidebar / toolbar
Place the workspace switcher and **New chat** at the top. Include Quick Search, Cognelle Ask, Library, Collections, Cognelle Lab, recent conversations, Archived, and the settings footer. Use the conversation menu for rename, archive, restore, and delete. Give the active row a subtle blue fill. Retain accessible names for truncated titles and icon controls. Keep the toolbar focused on navigation, the active title, and contextual actions. Quick Search groups results for conversations, documents, collections, models, and application sections. Support arrow keys and Enter, and restore focus on Escape.

### Chat
The empty state opens with **What are you curious about?** and “Ask anything or explore your knowledge.” Keep the composer available with an empty Library. Show concise prompts suited to the selected mode. Knowledge can show an inline hint when it has no ready sources and still accept a question to provide an insufficient-evidence response.

In the transcript, align user bubbles to the right with a subdued neutral fill and place assistant text on the flat reading surface. Use the saved turn outcome for the compact **General answer**, **Knowledge answer**, or **Insufficient evidence** label. Show search and review progress when retrieval runs. Grounded turns show numbered inline buttons and source chips. Show copy, regenerate, and stop controls with accessible labels. Use AI Elements and Streamdown for Markdown, tables, syntax-highlighted copyable code, and KaTeX math. Preserve selection while tokens arrive and follow the bottom only when the user is near it. Otherwise show a jump control.

Use a 25 px rounded Regular composer with a fine inset edge and a soft shadow. The phone composer uses a 22 px radius. The **Ask Cognelle** textarea grows to 160px and then scrolls within the control. The lower row has the attachment menu, a small **Auto**, **General**, or **Knowledge** menu, the model selector, the source scope when applicable, and **Send** or **Stop** at the right edge. A new chat follows the account’s preferred intelligence mode, which defaults to Auto. In Auto and Knowledge, the scope picker includes all ready sources, individual sources, and collections. An explicit empty scope is available. Restore mode and scope when returning to a conversation. Keep the controls within the composer and usable at 320px.

Use the selected model’s actual name and display its supported capabilities in the picker. Desktop model selection uses a searchable floating popover. On phones, the same choices open in a bottom sheet. Group models by connection, expose favorites and recent selections when available, and label unavailable entries. Keep the chosen model independent of mode and Library scope. Record the model alongside the author label in completed responses. When the user has no configured chat model, keep the workspace accessible and direct them to **AI Providers**.

Use **Attach to conversation** for temporary files in Auto and General. Show them as removable filename chips above the controls. Use **Import to Library** for files intended for indexing. Explain the temporary expiry in the attachment dialog. A Library import follows the indexing status of the source.

Archived conversations are readable and can be restored from the sidebar or their transcript. Show the restore action in place of the composer while archived.

Enter sends, Shift+Enter adds a line, and composition remains available for IME input. Give mobile users a visible send button. Surface rate limits and failures near the composer and preserve the input on failure.

### Sources
Show the filename, close control, authorized download, and page indicator where relevant. PDF renders fit to width with page navigation. A citation opens the exact PDF page with its supporting excerpt separately. Text, Markdown, DOCX, CSV, notes, and pasted content have safe text previews. Use extracted offsets to locate passages where available. Show an unavailable state for deleted sources. The desktop panel can remain open across messages. On mobile, use a dismissible sheet with focus restoration.

### Library
Use a Finder-inspired content list with title, type, status, pages, size, modified date, and contextual actions. The Library toolbar includes search, filters, and an import menu for files, **New note**, and **Paste text**. Columns collapse on mobile, and a row opens its preview. Show actual indexing stages. A failed source offers a readable error and retry. The delete confirmation names the document and explains its effect on citations. Collections has its own directory and a member picker. Deleting a collection keeps its documents in the Library.

### Cognelle Lab
Use a query and configuration rail on desktop and stack controls above results on mobile. Compare Semantic, Keyword, and Hybrid with the same query and scope. Show the submitted and rewritten query when rewriting is enabled. Provide document and collection scope, candidate count, top K, RRF k, context budget, and semantic similarity controls. Show measured duration, rank, source and page, passage, and branch-specific score. Label token estimates clearly. Let users review assembled context and explicitly generate a separate answer. Include empty, pending, error, and canceled states.

### Settings / authentication
Use compact grouped rows for General, Appearance, Intelligence, AI Providers, Models, Knowledge & Embeddings, Usage, and Privacy & Security. Provider rows show actual connection status, a masked credential, validation time, and the number of available models. Add and configure connections in a dialog or phone sheet. Credential fields are write-only. Use clear progress and retry states for embedding migration, with the current and target profile visible independently.

Appearance offers System, Light, and Dark, plus Clear, Frosted, or Reduced Transparency and a reduced-motion override. Accessible defaults and saved local choices apply to both desktop and mobile. Usage distinguishes reported tokens from unknown costs. Sign-in uses a centered form with appropriate autofill and readable errors.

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
Build semantic token layer and shadcn variants first; customize copied AI Elements components while retaining accessibility and streaming behavior. Use `Button`, `Tooltip`, `Dialog`, `Sheet`, `DropdownMenu`, `Command`, `Popover`, `ScrollArea` selectively; no nested scrolling without reason. Use CSS grid/flex and accessible pane resizing. All interactions connected to actual app state; no placeholder dead buttons, fake data or hidden error states. Prefer lightweight rendering, lazy-load PDF viewer/lab, avoid full-page rerenders for streaming, respect mobile performance. Test at 1728 × 1117, 1440 × 900, 1280 × 800, 1024 × 768, 768 × 1024, 402 × 874, 390 × 844, and 375 × 812. Include a 320 px overflow check. Cover light/dark and keyboard, source inspector open/closed, long filenames and Markdown, upload error, zero results and quota exhausted. Capture real screenshots after implementation. Verify no clipped controls, text contrast, touch targets, no overflow and accessible focus. Record unresolved limitations, not invented success.

## 9. Reference system
Use these as design principles rather than assets to copy:
- Apple Human Interface Guidelines — https://developer.apple.com/design/human-interface-guidelines/
- [Materials](https://developer.apple.com/design/human-interface-guidelines/materials)
- [Liquid Glass overview](https://developer.apple.com/documentation/TechnologyOverviews/liquid-glass)
- [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)
- [Motion](https://developer.apple.com/design/human-interface-guidelines/motion)
- [CSS backdrop filters](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/backdrop-filter)
- Sidebars — https://developer.apple.com/design/human-interface-guidelines/sidebars
- Toolbars — https://developer.apple.com/design/human-interface-guidelines/toolbars
- AI Elements — https://elements.ai-sdk.dev/
- shadcn/ui — https://ui.shadcn.com/
- WCAG 2.2 — https://www.w3.org/TR/WCAG22/

Design choices are proposed, not screenshot-verified. Actual browser rendering, contrast and mobile keyboard behavior must be validated during implementation.
