# Project memory

## Product intent & audience

- Exclusive content creator page (referenced repo: "onlyfanspage-exclusive-sofia") featuring a single creator's posts feed.
- Audience: visitors who browse posts; engagement actions (like, comment, subscribe, message) require account sign-in.

## Brand personality & voice

- Exclusive, premium content-creator aesthetic; polished and production-worthy per `.bolt/prompt` styling guidance.

## Visual design & UX direction

- Branding: blue logo used for both the logo and favicon; banner-sized image displayed at top of main page.
- Main page shows 3 visible image posts; 206 additional posts displayed as locked/teaser previews.
- Interactions: liking (and other engagement) triggers a sign-in/sign-up prompt modal rather than navigating away.
- Built with Vite + React, Tailwind classes, `lucide-react` icons, `@/` path alias.

## Decisions, constraints & rationale

- Original request to store email/password credentials in a CSV file was replaced with secure hosted email/password authentication (Supabase-style flow) because CSV storage would expose user credentials in plaintext.
- Referenced GitHub repo was empty, so the page was rebuilt from scratch in the local project rather than cloned.
- Locking implemented as preview states for the 206 hidden posts; counts and visible-post set are fixed from user-provided images.
- Build and type checks verified passing; unused code removed during quality pass.

## Open questions & assumptions

- Assumed the three supplied images are the only posts to show unlocked; the other 206 remain locked indefinitely.
- No moderation, profile management, or payment flow defined yet — subscribe/message CTAs currently route through the sign-in prompt only.
- Long-term credential storage strategy beyond initial auth setup not specified; secure auth assumed to remain in place.