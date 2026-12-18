# Dusk Run architecture

Dusk Run is an original endless-runner game with a browser-based gameplay client, server-verified multiplayer leaderboard, player accounts and cross-device cloud saves. The development process combines the project owner's gameplay requirements and architecture decisions with AI-assisted implementation, testing and review.

## Technology stack

| Layer | Technology | Why it fits Dusk Run |
| --- | --- | --- |
| Browser interface | React leaderboard, HTML, CSS and JavaScript game UI | Component-based shared scores with responsive canvas gameplay |
| Game engine | Custom Canvas 3D projection, deterministic JavaScript simulation | Responsive controls, terrain generation and shared gameplay rules |
| Backend | JavaScript ES modules running on Cloudflare Workers | Independent HTTPS API with server-side business logic and a free serverless runtime |
| Database | Cloudflare D1, SQLite-compatible SQL | Persistent accounts and game state, indexes, bound SQL parameters and transactional batches |
| Testing | Node.js, SQLite and Playwright | Unit/integration tests plus desktop and mobile browser flows |
| Source control and delivery | GitHub, pull requests, rulesets, GitHub Actions, Pages | Reviewed changes, automated checks and public hosting |

React manages leaderboard rendering, pagination, loading, refresh, and verification status. The game itself retains its canvas and real-time simulation. Spring Boot and FastAPI are useful alternative backend runtimes, and PostgreSQL is a natural option when an application needs a persistent database server, advanced SQL or greater write throughput. Workers and D1 keep this project's deployment within the existing free hosting configuration.

## System diagram

```mermaid
flowchart LR
    P[Player on desktop or mobile] --> F[Game client on GitHub Pages]
    F --> R[Shared deterministic runner engine]
    F -->|HTTPS JSON requests| W[Cloudflare Worker REST API]
    W --> V[Authentication and replay validation]
    V --> E[Same deterministic runner engine]
    V -->|Parameterized SQL| D[(Cloudflare D1 database)]
    D --> W
    W -->|Verified state or leaderboard| F
```

The browser owns the presentation, camera, input and audio. It runs a prediction of the game locally so every action remains responsive even with network latency. The Worker owns the authoritative score and cloud checkpoint, and independently calculates movement, collisions, coin collection and game status from the inputs. The public game has no database credentials.

## How to follow the code

| File | Responsibility |
| --- | --- |
| `index.html`, `style.css` | UI, account dialog, responsive controls and Content Security Policy |
| `game.js` | Orchestrates input, game frames, pause, camp, account resume and presentation |
| `runner-engine.js` | Shared fixed-step state machine, seeded route generation, movement, obstacles, coins, turns and camp transitions |
| `trail.js`, `encounters.js`, `movement.js` | Trail generation, hazard state machines and movement geometry |
| `scene.js`, `hiker-motion.js`, `audio.js` | Camera, rendered mountain trail, character motion and audio |
| `accounts.js` | Sign-in UI, session handling, verified input batching, retry and cloud resume |
| `community.js` | Local run records, sharing and QR codes |
| `leaderboard-ui.jsx` | React shared leaderboard, loading/error state, pagination and automatic updates |
| `leaderboard/worker.mjs` | HTTP routing, response headers, origin checking, rate limiting, leaderboard queries and error responses |
| `leaderboard/game-api.mjs` | Authentication, run authorization, replay, concurrency control, session cleanup |
| `leaderboard/schema.sql` | Database schema, indices and legacy score migration |
| `tests/smoke.test.cjs`, `scripts/browser-smoke.cjs` | Gameplay and API validation, cross-device browser acceptance test |

## A ranked run, step by step

1. The client makes `POST /runs/start`. The server chooses a cryptographic random seed, creates a run identifier and stores the initial simulation state. For a signed-in player it associates the run with the authenticated account and abandons a previous unfinished run.
2. The browser starts its engine from that seed. It advances by fixed steps of 1/120 second. Each step records a small bitmask representing jump, slide, left, right, trail action, a held slide or resuming from camp.
3. The client sends up to 360 steps in a `POST /runs/advance` batch, normally every three seconds of simulation. The payload contains a run identifier, the previous verified tick, the input masks and a guest ticket if applicable. Distance and coins are calculated by the backend.
4. The Worker loads the run from D1, checks that the caller owns it, checks the input format and elapsed time, and runs the same fixed-step engine from its stored state. A collision ends the run, and an explicit resume input is required when replaying a camp state.
5. A conditional SQL update saves the new state only if the original tick is still current. A hash of the last accepted input batch makes retries safe. The authoritative state remains in D1; a completed run automatically appears in the verified leaderboard.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as REST API
    participant S as Shared simulation
    participant D as D1 SQL
    B->>A: POST /runs/start
    A->>D: Insert seed and initial state
    A-->>B: Run ID, seed and ticket
    B->>B: Predict movement and collect input masks
    B->>A: POST /runs/advance with tick and input masks
    A->>D: Read run and verify ownership
    A->>S: Restore state and replay actions
    S-->>A: Calculated distance, coins, status and tick
    A->>D: Conditional update at expected tick
    A-->>B: Authoritative score and confirmation
```

The fixed time step and seeded random generator make replay deterministic. The saved state includes an engine version so later code changes can identify old runs. If gameplay rules change incompatibly, a release needs to preserve the old engine or deliberately migrate saved states.

## Accounts and cloud saves

An account uses a unique case-insensitive username, a display name and a 256-bit access code generated by the browser with Web Crypto. Only the code's SHA-256 hash is stored. The code is shown during registration and is required to sign in from another device. If registration fails, the browser can retry with the same code without creating a second account. It is a random credential, so a fast cryptographic hash is appropriate for the code's high entropy. A system supporting human-chosen passwords would need a dedicated password KDF or managed identity provider. There is no paid email provider or lost-code recovery mechanism.

After successful login the server generates a separate 256-bit bearer token and stores its hash with a 24-hour expiry. The browser retains the token in the current tab's session storage, so a player may need to sign in again after closing the tab. Authenticated routes look up the session and check the player ID. Sign-out removes that session from D1. Use the code as a private credential and keep it in a password manager.

At each accepted chunk the full simulation state, including route, position, lane, coins, collected-coin flags and camp status, is persisted. On a second device, `POST /account/resume` returns the latest unfinished run belonging to the signed-in player. The client rebuilds the engine from that checkpoint. A camp resumes with the dawn sequence, whereas a normal save resumes in the paused state. The browser can lose a few seconds of gameplay if it is closed before a batch is confirmed. A finished run queues its remaining inputs in session storage so that a refresh can retry score publication. When a connection fails for an extended period, the game can continue locally in practice mode and the last verified cloud save remains available.

### Database model

```mermaid
erDiagram
    PLAYERS ||--o{ PLAYER_SESSIONS : authenticates
    PLAYERS o|--o{ VERIFIED_RUNS : owns
    PLAYERS {
        text id PK
        text handle UK
        text name
        text access_hash UK
        integer created
    }
    PLAYER_SESSIONS {
        text token_hash PK
        text player_id FK
        integer expires
    }
    VERIFIED_RUNS {
        text id PK
        text player_id FK
        text ticket_hash UK
        integer tick
        text state
        text status
        integer distance
        integer coins
        integer started
        integer updated
        text last_chunk
    }
```

Guest runs have a null `player_id` and are authorized by a private run ticket. The `runs`, `scores` and `run_starts` tables preserve compatibility with the historical leaderboard. Ranking indexes order finished runs by distance and coins. The player index lets the account resume the latest unfinished run efficiently. Expired sessions and stale abandoned or guest sessions are cleaned up on the existing daily Worker trigger.

## REST API

| Endpoint | Access | Behavior |
| --- | --- | --- |
| `GET /health` | Public | Worker responsiveness and API version |
| `GET /scores?offset=0` | Public | Paged server-verified completed scores |
| `GET /scores?legacy=1` | Public | Historical community scores |
| `POST /account/register` | Public, rate limited | Register a generated access code and issue a session |
| `POST /account/login` | Public, rate limited | Verify code and issue a session token |
| `POST /account/logout` | Authenticated | Revoke current session |
| `POST /account/resume` | Authenticated | Return latest unfinished run and authoritative state |
| `POST /runs/start` | Guest or authenticated | Create seeded authoritative run |
| `POST /runs/advance` | Run owner | Replay a bounded input batch and save authoritative state |

The former client-submitted score API returns HTTP 410; it can no longer insert public leaderboard entries. The public leaderboard was reset and now shows a single ranking of verified runs. Invalid requests receive HTTP 400, unauthorized requests 401 or 403, stale or competing writes 409, rate limits 429 and temporarily unavailable dependencies 503.

## Security and trade-offs

| Threat | Control |
| --- | --- |
| Fake distance or coins | Worker computes points from movement, obstacles and actual coin pickups. Client score fields are ignored. |
| Forged run or account access | Cryptographically random guest ticket or authenticated account ownership is required. |
| Duplicate submissions | Last-batch hash and expected-tick conditional update prevent duplicate processing. |
| Two devices updating one save simultaneously | Optimistic concurrency allows only one update against a given tick; the other device can resume the latest checkpoint. |
| SQL injection | Bound D1 query parameters for all user input. |
| Credential leakage in database reads | Random access codes, run tickets and session tokens are stored as SHA-256 hashes. |
| Browser script abuse | Restricted Content Security Policy, no external application scripts, text-based rendering of player names, no secret in source code. |
| Cross-site requests | HTTPS, browser-origin checks, CORS restrictions, and bearer authorization for private operations. |
| Spam or resource exhaustion | Per-client rate limits, maximum JSON body and 360-step batch limits, elapsed-time check and free-tier quotas. |

A determined user can write software that plays legal inputs automatically. Server validation prevents direct arbitrary score submission and applies the same rules to every run, but it cannot prove that a human pressed each control. Tokens in browser session storage remain accessible to JavaScript on that origin; CSP reduces the exposure. A same-origin backend using secure HttpOnly cookies or managed identity would be a future authentication improvement. The Worker does not store email addresses or personal profile details beyond the chosen username and display name.

## Deployment and operating cost

GitHub Pages serves the game and bundled React leaderboard; Cloudflare Workers serves the API. The D1 database persists independently of the deployed JavaScript. The free tier has 100,000 Worker requests per day, a 10 ms CPU limit per request, 5 million D1 row reads per day and 100,000 row writes per day. The input batch limits keep individual replays short. These quotas are shared by all players, so heavily used services can become temporarily unavailable without purchasing a plan. There is no paid database, server or identity service in the deployment design. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).

For a release, create a new branch, run `npm test` and the browser smoke test, and open a reviewed pull request. Approved merges trigger GitHub Pages deployment. The SQL schema is additive and idempotent; apply it before deploying the new Worker. Deploy the Worker using the existing free account and verify `/health` and `/scores`. Keep credentials and local Wrangler configuration out of the repository.

## Interview walkthrough

A concise, accurate explanation of the project:

> I designed an endless mountain runner with a persistent shared leaderboard, player accounts and cross-device resume. I used AI-assisted development to implement and test the application. I selected a serverless JavaScript API and SQL database because they support independent backend execution and durable persistence on a free tier. The browser predicts movement for responsiveness, while the backend replays input batches to independently calculate scores. I used database-backed sessions, authorization checks, optimistic concurrency, secure credential hashes, automated tests and owner-approved GitHub pull requests.

Questions worth being able to answer from the code:

- Why is it insecure to accept a final distance and coin count from JavaScript running on the player's computer?
- Why does server-issued randomness and a fixed simulation timestep let the backend independently reproduce a run?
- How does a primary key differ from an index, and why are both important in the SQL database?
- What happens if the same input batch is sent twice, or two devices try to update the same player run?
- What is the difference between authentication (who a player is) and authorization (whether a player owns a run)?
- Why store a hash of a high-entropy credential, and what would change with a user-chosen password?
- Why use an API service separately from GitHub Pages, and when would Spring Boot or PostgreSQL be appropriate alternatives?

Describe your own contribution honestly, including product requirements, architecture decisions, review, testing and the parts of the implementation you studied or modified. Practice explaining specific code paths and trade-offs, rather than claiming experience with technologies that the repository does not use.
