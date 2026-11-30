# Fix the WalletConnect "getDefaultChain" crash

## What's happening
The error comes from the WalletConnect admin option in the wallet library. When a WalletConnect session (often an old one restored from the last visit) tells the app "the network changed", the library tries to look up the app's default network, but none was ever given to that wallet, so it crashes. It's noisy, it shows up as an unhandled error, and it can stop the admin sign-in from finishing.

## Plan
1. Give the WalletConnect admin wallet Base as its default network, plus the app's project ID, when it's set up.
2. Pass Base as the network everywhere admin wallets connect or reconnect automatically (the admin connect button and auto-reconnect), so a restored session always has a network.
3. Add a small safety net that quietly ignores this one known library error instead of letting it surface as a crash, so an old saved session can't break the page.
4. Check it: sign in as admin with MetaMask and with WalletConnect, reload the page, switch networks in the wallet, and make sure there's no error and sign-in completes.

## Technical details
- `src/lib/thirdweb.ts`: `createWallet("walletConnect", { walletConfig: { defaultChain: base } })` (confirm the exact option name against the installed thirdweb 5.119 types before editing) and do the same for MetaMask/Coinbase if the type allows.
- Admin `ConnectButton` / `AutoConnect` usages: add `chain={base}` and `chains={[base]}`.
- `src/main.tsx`: an `unhandledrejection` listener that calls `preventDefault()` only when the message includes `getDefaultChain`.
