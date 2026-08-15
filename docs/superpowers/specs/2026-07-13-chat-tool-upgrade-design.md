# Hex64 Chat Tool Upgrade Design

Date: 2026-07-13

## Objective

Upgrade the single-conversation Hex64 Chat Server (`bin/chat-server.mjs`) to a multi-topic chat interface with search, mobile support, and UI polish — enabling systematic AI training data collection via daily use.

## Architecture Decision

**All client-side storage (localStorage)** — no server-side conversation storage.

- Topics and messages stored entirely in localStorage.
- Server remains stateless: only handles AI API calls and appends to training JSONL.
- New server endpoint: `/api/stats` returns JSONL file statistics.

## Data Model (localStorage)

Key | Value
----|------
`hex64_topics` | `[{ id, title, createdAt, updatedAt, msgCount }]` — topic index
`hex64_topic_{id}` | `[{ role, text, hex, ts }]` — message array per topic
`hex64_active` | `"topic id"` — currently selected topic

- Topic title: auto-generated from first message first 15 chars; user can rename inline.

## UI Layout (Desktop)

```
┌──────────────────────────────────────────────────────┐
│ ☰ Hex64 对话  [数据用于AI训练] [12条]  [≡ menu]      │
├────────────┬─────────────────────────────────────────┤
│ Search...  │                                         │
│ ───────── │  Message thread for current topic       │
│ Topic 1    │   User msg + hexagram card             │
│ Topic 2    │   AI reply + hexagram card             │
│ Topic 3 ●  │   (typing indicator when waiting)      │
│            │                                         │
│ [New Chat] │   [Input text]                [↑]      │
└────────────┴─────────────────────────────────────────┘
```

- Left sidebar ~220px, topic list with scroll
- Selected topic highlighted with active indicator (●)
- Each topic row: title, time, msg count

## UI Layout (Mobile, <600px)

- Left sidebar hidden by default
- ☰ hamburger in banner opens sidebar as full-screen overlay
- Chat area spans full width
- Input bar adapts to viewport

## Features

### 1. Topic Management
- **New topic**: "New Chat" button at bottom of sidebar, auto-named after first message
- **Switch topic**: click topic in sidebar
- **Rename topic**: double-click title inline edit
- **Delete topic**: hover reveal delete button (desktop) / long-press (mobile), with confirmation
- **Auto-save**: every message triggers localStorage save

### 2. Search
- Input at top of sidebar, real-time filters topic list by title match
- V1: topic-only search (no cross-topic message search)

### 3. Typing Indicator
- During AI response: pulse animation dots below last message
- Replaces current static "思考中…" text

### 4. Training Data Collection
- Existing JSONL logging unchanged (`data/training/chat-YYYY-MM-DD.jsonl`)
- New server endpoint: `GET /api/stats` → `{ total, today }` counts
- Banner shows live count badge

### 5. UI Polish
- Dark theme refinements: better contrast, hover states, transitions
- Error state styling for failed AI calls
- Smooth scroll-to-bottom on new messages
- Timestamps shown per message (existing, already deployed)

## Server Changes

One new endpoint in `bin/chat-server.mjs`:

```
GET /api/stats → { success: true, total: 42, today: 3 }
```

Reads JSONL file, counts lines. No authentication (local-only tool).

## Files Affected

- `bin/chat-server.mjs` — PAGE template replaced, route added for `/api/stats`

## Out of Scope

- Server-side conversation storage (SQLite, file-based)
- User authentication
- Multi-user support
- Training data labeling workflow
- Export to specific training formats (JSONL is the format)

## Success Criteria

1. Multi-topic: create 3 topics, switch between them, messages stay separated
2. Persistence: refresh page, all topics and messages restored
3. Search: create topics with distinct titles, search filters correctly
4. Mobile: sidebar collapses, hamburger opens/closes, chat usable on 375px viewport
5. Typing indicator: visible during AI response, disappears when reply arrives
6. Training data: `/api/stats` returns correct counts, JSONL continues to append
