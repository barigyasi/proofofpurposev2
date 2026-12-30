// Crawler-friendly OG renderer for /receipts/:id share links.
// Browsers get a 302 to the SPA route; crawlers get static HTML with og:* tags.
import { createPublicClient, http } from "npm:viem@2.21.40";
import { base } from "npm:viem@2.21.40/chains";

const RECEIPT_NFT_ADDRESS = (Deno.env.get("RECEIPT_NFT_ADDRESS") ?? "").toLowerCase();
const RPC_URL = Deno.env.get("BASE_RPC_URL") ?? "https://mainnet.base.org";

const getReceiptAbi = [
  {
    type: "function",
    name: "getReceipt",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "champion", type: "address" },
          { name: "vendor", type: "address" },
          { name: "usdcAmount", type: "uint256" },
          { name: "purposeAmount", type: "uint256" },
          { name: "chargeId", type: "bytes32" },
          { name: "settledAt", type: "uint64" },
          { name: "championName", type: "string" },
          { name: "vendorName", type: "string" },
        ],
      },
    ],
  },
] as const;

async function readPublicReceipt(tokenId: bigint): Promise<{ usdcAmount: bigint; purposeAmount: bigint } | null> {
  if (!/^0x[a-f0-9]{40}$/.test(RECEIPT_NFT_ADDRESS)) return null;
  try {
    const client = createPublicClient({ chain: base, transport: http(RPC_URL) });
    const r = await client.readContract({
      address: RECEIPT_NFT_ADDRESS as `0x${string}`,
      abi: getReceiptAbi,
      functionName: "getReceipt",
      args: [tokenId],
    });
    return { usdcAmount: r.usdcAmount, purposeAmount: r.purposeAmount };
  } catch {
    return null;
  }
}

const CRAWLER_UA = /facebookexternalhit|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|TelegramBot|Pinterest|redditbot|Embedly|Googlebot|bingbot|Applebot|Yandex|DuckDuckBot|SkypeUriPreview|vkShare|W3C_Validator|baiduspider|bot|crawler|spider/i;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
};

const DEFAULT_ORIGIN = "https://popmgm.org";
const PROJECT_ID = "1c168163-5753-4459-a102-346736aaa20e";
function safeOrigin(raw: string | null): string {
  if (!raw) return DEFAULT_ORIGIN;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return DEFAULT_ORIGIN;
    const h = u.hostname.toLowerCase();
    const ok = h === "popmgm.org" || h === "www.popmgm.org" ||
      ((h.endsWith(".lovable.app") || h.endsWith(".lovableproject.com")) && h.includes(PROJECT_ID));
    return ok ? `https://${u.host}` : DEFAULT_ORIGIN;
  } catch {
    return DEFAULT_ORIGIN;
  }
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function html({ title, description, image, url }: { title: string; description: string; image: string; url: string }) {
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${esc(url)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${esc(image)}" />
<meta property="og:url" content="${esc(url)}" />
<meta property="og:type" content="article" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(image)}" />
<meta http-equiv="refresh" content="0; url=${esc(url)}" />
</head><body><p>Redirecting to <a href="${esc(url)}">${esc(url)}</a>…</p></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const url = new URL(req.url);
  // path: /receipt-og/:id  OR  /receipt-og?id=
  const idFromPath = url.pathname.split("/").filter(Boolean).pop();
  const idParam = url.searchParams.get("id") ?? (idFromPath && idFromPath !== "receipt-og" ? idFromPath : null);
  const ua = req.headers.get("user-agent") ?? "";
  const isCrawler = CRAWLER_UA.test(ua);

  // Build the canonical SPA URL we want humans + crawlers to reference.
  // Only ever send visitors to our own site — never to a caller-supplied host.
  const origin = safeOrigin(url.searchParams.get("origin"));
  const safeId = idParam && /^\d{1,20}$/.test(idParam) ? idParam : null;
  const spaUrl = safeId ? `${origin}/receipts/${safeId}` : origin;

  if (!isCrawler) {
    return Response.redirect(spaUrl, 302);
  }

  let title = "POP Receipt — Proof of Purpose";
  let description = "On-chain donation receipt minted on Base. Verifiable forever.";

  if (safeId) {
    title = `POP Receipt #${safeId} — Proof of Purpose`;
    description = `On-chain receipt #${safeId} minted on Base. Verifiable forever.`;
    // Amounts are read from the public receipt on Base — never from the
    // private sales records.
    const receipt = await readPublicReceipt(BigInt(safeId));
    if (receipt) {
      const purpose = Number(receipt.purposeAmount) / 1e18;
      const usdc = Number(receipt.usdcAmount) / 1e6;
      title = `POP Receipt #${safeId} — ${purpose.toFixed(2)} $PURPOSE`;
      const settled = usdc > 0 ? ` · ${usdc.toFixed(2)} USDC settled` : "";
      description = `On-chain proof of a community redemption on Base.${settled} Verifiable forever at popmgm.org.`;
    }
  }

  const image = `${origin}/og-image.png`;

  return new Response(html({ title, description, image, url: spaUrl }), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=600",
      ...corsHeaders,
    },
  });
});
