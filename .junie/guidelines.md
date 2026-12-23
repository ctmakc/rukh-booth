# Guidelines for RUKH Booth
- Read docs/SPEC.md first. It is the contract between modules: keep exported names and message shapes exactly as written.
- Vanilla ES modules, no framework, no runtime dependency, no build step. Two-space indent, short comments that explain why.
- This is a standalone project. Never read, import or copy code from other folders on this machine.
- Never put user text into HTML strings, use textContent. No secrets, no analytics, no external requests at run time.
- Camera frames never leave the browser.
- Never use Riot Games, VALORANT or League of Legends names, art or sounds.
- Tests: `node --test tests/<file>`. Every test file finishes in under 20 seconds. Do not start servers that keep running.
- Do not deploy, do not push, do not commit.
