When doing almost anything...

- After making a change, you should run `npm run lint && npm run build && npm run test` to make sure things compile and tests pass.
  - Exception, if you're working on some image-related utility rather than the web app, you don't have to run those things.
- If your work affects the web app, you should probably use Playwright to test things out.

When writing the TypeScript+React side...

- By default, every user setting/preference should be saved to local storage. A user's experience should be fairly undisturbed by a page refresh.
- By default, every button, checkbox, and drop down should have hover text explaining what it does.
- useEffect is for synchronizing a React component with external systems (anything outside of React's state and props); if you are not doing that, then do not use useEffect.
- Most of the time you do not need useMemo. Ask me before using useMemo.

When manually testing the web app in a browser...

- Use a fresh, previously unused dev-server port for each QA session instead of reusing port 4173. Close the QA tab and stop the server afterward; do not click "New game" merely to clean up test state, because that can surface reset confirmations and reuse persisted state from the shared origin.

Even though the original board game supports multiple players for the investigators, we always treat the investigator side as a single player, making this a 2 player game.

Also, try to test UI features and changes in Android Chrome and Android Firefox.
