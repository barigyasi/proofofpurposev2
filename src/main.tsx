import { createRoot } from "react-dom/client";
import { HelmetProvider } from "react-helmet-async";
import App from "./App.tsx";
import "./index.css";
import { isWalletConnectChainChangeError } from "@/lib/thirdweb";

// Ignore the known WalletConnect UniversalProvider.onChainChanged unhandled rejection
// fired when a stale relay chainChanged event arrives without an initialized eip155 provider.
window.addEventListener("unhandledrejection", (event) => {
  if (isWalletConnectChainChangeError(event.reason)) {
    event.preventDefault();
    console.warn("Ignored stale WalletConnect chainChanged event:", event.reason);
  }
});

createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <App />
  </HelmetProvider>,
);
