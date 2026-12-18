# Dusk Run

[Play Dusk Run](https://srivathsa49.github.io/dusk-run/) · [GitHub repository](https://github.com/srivathsa49/dusk-run)

An endless mountain runner with a chase camera that gradually moves into first person. Look into upcoming switchbacks, collect coins, and make it down the trail as night falls. Watch for hazard signs and listen for falling rocks or a mountain goat. The warning gives you time to brake, and continuing into danger ends the run.

| Controls | Action |
| --- | --- |
| ← / → or A / D | Change lanes, or queue the upcoming signed turn once the trail narrows or you reach the final stretch |
| ↑, W, or Space | Jump |
| ↓ or S | Slide beneath branches or down steep slopes |
| E or **Trail action** | Brake for danger, retreat from a goat, climb a step, or resume when the trail clears |
| Esc | Pause or resume |

On touchscreens, swipe left or right to steer, up to jump, or down to slide. Hold your finger down after a downward swipe to keep sliding. When danger appears, tap the trail or **Brake**. After stopping for a goat, swipe down or tap **Back away**. Use **Climb** or **Keep running** when those buttons appear. **Trail action** below the game does the same thing.

Open **Audio settings** from the speaker button to toggle mountain sounds and choose the built-in music, music from your device, or no background music. Selected audio files stay on your device and play in order during the run. Select them again after reloading.

Select **Share game** to copy the public link or save its QR code. **Leaderboard** ranks server-verified finished runs by distance and then coins. The shared board has one ranking for all players and updates once a finished run is verified. Leave the nickname field blank to get a funny trail name for that run. Use the page buttons to see older and lower-ranked results.

Each hazard explains itself the first time you encounter it on this browser. Later encounters use signs and sound, with room to brake before the goat or falling rocks. After each 10 km milestone, the next safe clearing becomes an overnight checkpoint. The HUD shows the distance to the next camp. At the tent and campfire, select **Start next morning** to watch the sunrise and continue from the same clearing with your coins. Sign in to resume the latest server-verified position and coins on another device, including a camp saved overnight.

## Run locally

With Node.js 22.18 or later, run `npm ci` and `npm run build` to compile the React leaderboard. Open `index.html` in a browser for device-only practice. Run `npm test` for the simulation, API and security tests. To run the desktop and mobile browser test, use `npm ci`, `npx playwright-core install chromium`, then `npm run test:browser`. On Windows the browser test can also use an installed Microsoft Edge. All tests use an isolated SQLite database, so they leave the real leaderboard untouched.

## GitHub and deployment

The repository’s `origin` is the GitHub project. Git Credential Manager handles Git sign-in on Windows. GitHub CLI is optional. With GitHub CLI installed, `gh auth login --web` connects your account and `gh auth setup-git` configures Git to use it. For pull request work in ChatGPT, install and authorize the GitHub connector for this repository.

```sh
git clone https://github.com/srivathsa49/dusk-run.git
cd dusk-run
git switch -c codex/my-change
# Edit and test the game.
git add <changed-files>
git commit -m "Describe the change"
git push -u origin codex/my-change
```

Open a pull request into `main` on GitHub. The repository owner, @srivathsa49, controls updates to existing branches and authorizes merges to `main` through pull requests. Direct pushes to `main`, force pushes and branch deletions are restricted. Outside contributors can work in their own forks and submit pull requests. If a contributor needs to update an existing upstream branch, the owner must explicitly grant an appropriate exception. The pull request workflow runs the tests with read-only access. The Pages workflow publishes approved changes to `main`. For a fork, select **Settings → Pages → GitHub Actions** as the source and update the fallback share URL in `config.js`. The share panel uses the live site's own URL on HTTPS.

[GitHub Pages source settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub CLI authentication](https://docs.github.com/en/github-cli/github-cli/authenticating-with-github-cli)

## Shared leaderboard

The public game uses a shared leaderboard on Cloudflare Workers Free and D1. Local practice runs do not enter the shared ranking. To configure a separate board for a fork, deploy the included Worker and D1 database on a Workers Free account.

1. In `leaderboard/`, run `npx wrangler login` and `npx wrangler d1 create dusk-run-scores`.
2. Copy `wrangler.example.toml` to `wrangler.toml` and replace the database ID. Set `GAME_ORIGIN` to the site origin without its repository path or a trailing slash.
3. Run `npx wrangler d1 execute dusk-run-scores --remote --file schema.sql`, then `npx wrangler deploy`.
4. Set `leaderboardApi` in `config.js` to your Worker’s HTTPS URL followed by `/scores`, and update the `connect-src` URL in the Content Security Policy in `index.html`. Open a pull request into `main`.

### Player accounts and verified scores

Choose **Sign in → Create free account** and save the generated private access code. Use your username and code to sign in on another device. There is no email sign-in or paid authentication service. The access code cannot be recovered if it is lost. Guests can also play ranked runs. A signed-in player's latest unfinished ranked run is saved on the server every three seconds of simulation, and when pausing, reaching camp or finishing. Choose **My account → Resume verified cloud run** on another device. Starting a new ranked run replaces the previous unfinished cloud save. Offline play and local checkpoint restoration remain available as practice.

The public leaderboard only accepts scores calculated by the server from a deterministic replay of player inputs. The leaderboard was reset to start fresh with server-verified scores. Account access codes and short-lived session tokens are randomly generated; the database stores their hashes. The server checks run ownership, validates action batches, checks elapsed time and uses atomic updates to prevent duplicate or competing submissions. Automation can still execute valid gameplay inputs, so the system protects score integrity without claiming to distinguish every bot from a human.

### Architecture and security

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, database model, API contracts, security decisions, deployment workflow and an interview-oriented code walkthrough. The application uses a JavaScript game, a React leaderboard, and a separately deployed server-side JavaScript REST API with Cloudflare Workers and a D1 SQL database. Node.js and Playwright are development and test tooling. GitHub Actions automates checks and deployment. All hosting and service configuration uses free tiers with request, compute and storage quotas.

[Cloudflare D1 setup](https://developers.cloudflare.com/d1/get-started/)

## Credits

Original game, mountain artwork, character animation, and synthesized ambience. The local QR encoder is [qrcode-generator 1.4.4](https://www.npmjs.com/package/qrcode-generator/v/1.4.4) by Kazuhiko Arase, distributed under the [MIT license](vendor/LICENSE-qrcode-generator.txt).
