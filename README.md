# ApexRoom

ApexRoom is a **multi-participant video conferencing web application** built with React, Node.js, Express, Socket.IO, WebRTC, and MongoDB. It supports group video/audio calls, host admission controls, real-time room chat, host-only server-saved screen recordings, live speech transcription, and post-meeting AI summaries powered by Google Gemini.

## Features

* **Multi-Participant Video & Audio Calls (3+ Users):** Full-mesh WebRTC peer connections with targeted Socket.IO signaling (`offer`, `answer`, `ice-candidate`) and a responsive video grid.
* **Waiting Room & Host Admission:** Guests enter their name and request entry; the host can admit or deny participants in real time.
* **Media Controls & Screen Sharing:** Mute/unmute microphone, toggle camera on/off, and share your screen across all connected peers using WebRTC `replaceTrack()`.
* **Live Group Chat:** Real-time collapsible room chat with unread message badges and automatic persistence to MongoDB.
* **Host-Only Screen Recording:** Only the meeting host can record the screen and audio (`MediaRecorder` + `AudioContext`). Recordings are automatically uploaded and saved to the backend server (`backend/recordings/`) when stopped or when the meeting ends.
* **Live Speech Capture & AI Meeting Summaries:**
  * Captures finalized spoken lines via the browser's `SpeechRecognition` API while unmuted, tagged with each speaker's name.
  * Merges spoken transcripts and chat logs in chronological order and generates a structured summary (**Overview**, **Key Points**, **Decisions**, and **Action Items**) using **Gemini (`gemini-2.5-flash`)** when `GEMINI_API_KEY` is configured (with a built-in extractive fallback if no key is set).
  * View summaries, playback recordings, inspect transcripts/chat logs, copy Markdown, or regenerate summaries on `/summary/:meetingId` and from **History**.

## Architecture

```text
                       ApexRoom
                          │
             ┌────────────┴────────────┐
             │                         │
         Frontend                   Backend
       React + Vite            Node.js + Express
             │                         │
             │                    REST APIs + /recordings
             │                         │
             │                 MongoDB + Gemini API
             │
     Socket.IO Signaling & Chat
             │
             ▼
   WebRTC Mesh (3+ Participants)
             │
             ▼
   ┌────────────────────────┐
   │ Audio + Video + Screen │
   └────────────────────────┘
```

### Communication & Summary Flow

1. Users authenticate, create/schedule or join a meeting, and pass host admission if joining as a participant.
2. Each client acquires local media (with graceful audio-only / receive-only fallbacks) and joins the Socket.IO room (`join-room`).
3. Socket.IO routes targeted `offer`, `answer`, and `ice-candidate` messages by `socketId` to establish a peer-to-peer WebRTC mesh between all participants.
4. `chat-message` and `transcript-chunk` events are persisted to MongoDB (`chatLogs` and `transcript`) as the meeting progresses.
5. When the host ends the meeting, the backend sorts the combined speech and chat timeline chronologically and calls Gemini to generate and save the meeting summary.

## Technologies Used

* **React.js + Vite + React Router** — Frontend & SPA routing
* **Node.js + Express.js** — Backend REST API & static recording serving
* **Socket.IO** — Targeted WebRTC signaling, admission requests, chat, and transcript events
* **WebRTC** — Peer-to-peer audio, video, and screen sharing
* **MongoDB + Mongoose** — User, meeting, chat log, transcript, and summary persistence
* **Google Gemini API (`gemini-2.5-flash`)** — Post-meeting AI summarization

## Environment Variables

### Backend (`backend/.env`)

```env
PORT=3000
MONGO_URI=your_mongodb_connection_string
CLIENT_URL=http://localhost:5173
JWT_SECRET=your_jwt_secret
GEMINI_API_KEY=your_google_gemini_api_key
```

> **Note:** Keep `GEMINI_API_KEY` strictly on the backend (`backend/.env`), never in the frontend.

### Frontend (`frontend/.env`)

```env
VITE_API_URL=http://localhost:3000
```

## Running Locally

1. **Start the backend:**
   ```bash
   cd backend
   npm install
   npm run dev
   ```

2. **Start the frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## Deployment (Render)

* `frontend/public/_redirects` includes `/* /index.html 200` for SPA routing.
* On Render Static Sites, also ensure **Redirects/Rewrites** has a `Rewrite` rule from `/*` to `/index.html` so reloading nested routes (`/dashboard`, `/history`, `/meet/:meetingId`, `/summary/:meetingId`) works cleanly.
